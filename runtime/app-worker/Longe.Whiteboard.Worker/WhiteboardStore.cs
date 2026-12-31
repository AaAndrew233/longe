using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Longe.AppWorker;

namespace Longe.Whiteboard.Worker;

/// <summary>
/// Private-directory multi-board store for the bundled Longe Whiteboard application.
/// Persists boards under <c>boards/&lt;boardId&gt;.json</c>, binary assets under <c>assets/</c>,
/// daily backups under <c>backups/</c>, and index + preferences in <c>index.json</c>.
/// Every worker round-trip stays strictly within 64 KiB UTF-8 JSON via chunked transfer.
/// Also exposes <c>longe.resource.read@1</c> so Longe Agent can read/search authorized boards.
/// </summary>
internal sealed class WhiteboardStore
{
    internal const string ResourceReadInterface = "longe.resource.read@1";
    private const int ChunkOutChars = 36 * 1024;
    private const int ResourceRoom = 48 * 1024;
    private const int MaxBoardChars = 16 * 1024 * 1024;
    private const int MaxAssetBase64Chars = 24 * 1024 * 1024;
    private const int MaxBoardName = 64;
    private const int MaxPrefsChars = 32 * 1024;
    private const int MaxUploads = 32;
    private const int MaxSearchHits = 20;
    private const int MaxSearchQueryCodePoints = 256;
    private const int MaxSearchCursorLength = 128;
    private static readonly TimeSpan UploadTtl = TimeSpan.FromMinutes(10);

    private static readonly JsonSerializerOptions WireJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private static readonly JsonSerializerOptions DiskJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = true
    };

    private sealed class Refusal(string code, string? detail = null) : Exception(code)
    {
        internal string Code => Message;
        internal string? Detail => detail;
    }

    private sealed class IndexDoc
    {
        public int Schema { get; set; } = 1;
        public long Revision { get; set; }
        public string? ActiveBoardId { get; set; }
        public List<BoardMeta> Boards { get; set; } = [];
        public JsonElement? Prefs { get; set; }
    }

    private sealed class BoardMeta
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string CreatedAt { get; set; } = "";
        public string UpdatedAt { get; set; } = "";
        public int CardCount { get; set; }
        public int FrameCount { get; set; }
        public int EdgeCount { get; set; }
        public string Digest { get; set; } = "";
    }

    private sealed class AssetMeta
    {
        public string Mime { get; set; } = "application/octet-stream";
        public long Bytes { get; set; }
    }

    private sealed class UploadBuffer(string key, int total, string? mime = null)
    {
        public string Key { get; } = key;
        public int Total { get; } = total;
        public string? Mime { get; } = mime;
        public StringBuilder Data { get; } = new(Math.Min(total, 65536));
        public DateTimeOffset Touched { get; set; } = DateTimeOffset.UtcNow;
    }

    private sealed record CardProjection(string Id, string Title, string Body, string UpdatedAt, string Digest);

    private readonly string home;
    private readonly string indexPath;
    private readonly string boardsDir;
    private readonly string assetsDir;
    private readonly string backupsDir;
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<string, UploadBuffer> boardUploads = new(StringComparer.Ordinal);
    private readonly Dictionary<string, UploadBuffer> assetUploads = new(StringComparer.Ordinal);

    internal WhiteboardStore(string home)
    {
        this.home = Path.GetFullPath(home);
        indexPath = Path.Combine(this.home, "index.json");
        boardsDir = Path.Combine(this.home, "boards");
        assetsDir = Path.Combine(this.home, "assets");
        backupsDir = Path.Combine(this.home, "backups");
        Directory.CreateDirectory(this.home);
        Directory.CreateDirectory(boardsDir);
        Directory.CreateDirectory(assetsDir);
        Directory.CreateDirectory(backupsDir);
    }

    internal async Task<JsonElement> AnswerAsync(WorkerRequest request, CancellationToken stop)
    {
        if (request.Interface == ResourceReadInterface)
            return await HandleResourceReadAsync(request.Operation, request.Input, stop).ConfigureAwait(false);
        if (request.Interface != null)
            throw new InvalidOperationException($"Unsupported interface: {request.Interface}");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            PruneStaleUploads();
            var input = request.Input;
            return request.Operation switch
            {
                "state" => GetState(),
                "readBoard" => ReadBoard(input),
                "saveBoard" => SaveBoard(input),
                "createBoard" => CreateBoard(input),
                "renameBoard" => RenameBoard(input),
                "deleteBoard" => DeleteBoard(input),
                "setActive" => SetActive(input),
                "savePrefs" => SavePrefs(input),
                "saveAsset" => SaveAsset(input),
                "readAsset" => ReadAsset(input),
                _ => throw new InvalidOperationException($"Unknown operation: {request.Operation}")
            };
        }
        catch (Refusal refusal)
        {
            return Wire(new { refused = refusal.Code, detail = refusal.Detail });
        }
        finally
        {
            gate.Release();
        }
    }

    private JsonElement GetState()
    {
        var index = LoadOrInitIndex();
        return Wire(new
        {
            revision = index.Revision,
            boards = index.Boards,
            activeBoardId = index.ActiveBoardId,
            prefs = index.Prefs
        });
    }

    private JsonElement ReadBoard(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var boardId = OptionalText(input, "boardId") ?? index.ActiveBoardId;
        var offset = ParseOptionalNonNegInt(input, "offset") ?? 0;
        if (!ValidId(boardId))
            throw new Refusal("INVALID_BOARD_ID", "画板编号无效。");
        var meta = index.Boards.FirstOrDefault(b => b.Id == boardId)
            ?? throw new Refusal("NOT_FOUND", "找不到指定的画板。");

        var path = BoardPath(meta.Id);
        var text = File.Exists(path) ? File.ReadAllText(path, Encoding.UTF8) : EmptyBoardJson();
        if (offset > text.Length) offset = text.Length;
        var len = Math.Min(ChunkOutChars, text.Length - offset);
        var chunk = text.Substring(offset, len);
        var next = offset + len < text.Length ? (int?)(offset + len) : null;

        return Wire(new
        {
            revision = index.Revision,
            board = meta,
            chunk,
            offset,
            total = text.Length,
            next
        });
    }

    private JsonElement SaveBoard(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var boardId = RequiredText(input, "boardId");
        if (!ValidId(boardId))
            throw new Refusal("INVALID_BOARD_ID", "画板编号无效。");
        var meta = index.Boards.FirstOrDefault(b => b.Id == boardId)
            ?? throw new Refusal("NOT_FOUND", "找不到指定的画板。");

        var expectedRev = ParseOptionalLong(input, "revision");
        var uploadId = OptionalText(input, "uploadId");
        var chunk = OptionalText(input, "chunk") ?? "";
        var offset = ParseOptionalNonNegInt(input, "offset") ?? 0;
        var total = ParseOptionalNonNegInt(input, "total") ?? chunk.Length;
        var commit = OptionalBool(input, "commit") ?? true;
        var backup = OptionalBool(input, "backup") ?? false;
        var name = OptionalText(input, "name");

        if (total < 0 || total > MaxBoardChars)
            throw new Refusal("TOO_LARGE", "画板数据超出体积限制。");

        string fullText;
        if (offset == 0 && commit && chunk.Length == total && string.IsNullOrEmpty(uploadId))
        {
            fullText = chunk;
        }
        else
        {
            if (string.IsNullOrEmpty(uploadId))
            {
                if (offset != 0) throw new Refusal("BAD_OFFSET", "分片偏移无效。");
                if (boardUploads.Count >= MaxUploads) throw new Refusal("BUSY", "正在保存的任务过多，请稍后再试。");
                uploadId = NewOpaqueId("up");
                boardUploads[uploadId] = new UploadBuffer(boardId, total);
            }
            if (!boardUploads.TryGetValue(uploadId, out var buf) || buf.Key != boardId || buf.Total != total)
                throw new Refusal("BAD_UPLOAD", "保存会话已失效，请重试。");
            if (offset != buf.Data.Length)
                throw new Refusal("BAD_OFFSET", "分片顺序不一致。");
            if (buf.Data.Length + chunk.Length > MaxBoardChars)
            {
                boardUploads.Remove(uploadId);
                throw new Refusal("TOO_LARGE", "画板数据超出体积限制。");
            }
            buf.Data.Append(chunk);
            buf.Touched = DateTimeOffset.UtcNow;

            if (!commit)
                return Wire(new { revision = index.Revision, uploadId });

            if (buf.Data.Length != buf.Total)
            {
                boardUploads.Remove(uploadId);
                throw new Refusal("INCOMPLETE", "画板分片不完整。");
            }
            fullText = buf.Data.ToString();
            boardUploads.Remove(uploadId);
        }

        if (expectedRev.HasValue && expectedRev.Value != index.Revision)
            throw new Refusal("STALE", "画板已被其他窗口更新，请刷新后再保存。");

        // Validate JSON structure and count elements
        int cardCount, frameCount, edgeCount;
        try
        {
            using var doc = JsonDocument.Parse(fullText);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                throw new Refusal("INVALID_JSON", "画板数据必须是 JSON 对象。");
            cardCount = CountArray(doc.RootElement, "cards");
            frameCount = CountArray(doc.RootElement, "frames");
            edgeCount = CountArray(doc.RootElement, "edges");
        }
        catch (JsonException)
        {
            throw new Refusal("INVALID_JSON", "画板数据 JSON 格式无效。");
        }

        var now = DateTimeOffset.UtcNow.ToString("O");
        WriteAtomicText(BoardPath(meta.Id), fullText);
        if (backup)
        {
            var stamp = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd");
            WriteAtomicText(Path.Combine(backupsDir, $"{meta.Id}_{stamp}.json"), fullText);
        }

        if (!string.IsNullOrWhiteSpace(name))
        {
            var clean = name.Trim();
            if (clean.Length > MaxBoardName) clean = clean[..MaxBoardName];
            meta.Name = clean;
        }
        meta.UpdatedAt = now;
        meta.CardCount = cardCount;
        meta.FrameCount = frameCount;
        meta.EdgeCount = edgeCount;
        meta.Digest = Sha256Hex(fullText);
        index.Revision++;
        SaveIndex(index);

        return Wire(new { revision = index.Revision, board = meta });
    }

    private JsonElement CreateBoard(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var rawName = OptionalText(input, "name")?.Trim();
        var name = string.IsNullOrEmpty(rawName) ? $"白板 {index.Boards.Count + 1}" : rawName;
        if (name.Length > MaxBoardName) name = name[..MaxBoardName];

        var expectedRev = ParseOptionalLong(input, "revision");
        if (expectedRev.HasValue && expectedRev.Value != index.Revision)
            throw new Refusal("STALE", "画板列表已更新，请重试。");

        var now = DateTimeOffset.UtcNow.ToString("O");
        var id = NewOpaqueId("wb");
        var empty = EmptyBoardJson();
        WriteAtomicText(BoardPath(id), empty);

        var meta = new BoardMeta
        {
            Id = id,
            Name = name,
            CreatedAt = now,
            UpdatedAt = now,
            CardCount = 0,
            FrameCount = 0,
            EdgeCount = 0,
            Digest = Sha256Hex(empty)
        };
        index.Boards.Add(meta);
        index.ActiveBoardId = id;
        index.Revision++;
        SaveIndex(index);

        return Wire(new { revision = index.Revision, board = meta });
    }

    private JsonElement RenameBoard(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var boardId = RequiredText(input, "boardId");
        var rawName = RequiredText(input, "name").Trim();
        if (rawName.Length == 0) throw new Refusal("INVALID_NAME", "画板名称不能为空。");
        if (rawName.Length > MaxBoardName) rawName = rawName[..MaxBoardName];

        var meta = index.Boards.FirstOrDefault(b => b.Id == boardId)
            ?? throw new Refusal("NOT_FOUND", "找不到指定的画板。");
        var expectedRev = ParseOptionalLong(input, "revision");
        if (expectedRev.HasValue && expectedRev.Value != index.Revision)
            throw new Refusal("STALE", "画板列表已更新，请重试。");

        meta.Name = rawName;
        meta.UpdatedAt = DateTimeOffset.UtcNow.ToString("O");
        index.Revision++;
        SaveIndex(index);
        return Wire(new { revision = index.Revision, board = meta });
    }

    private JsonElement DeleteBoard(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var boardId = RequiredText(input, "boardId");
        if (index.Boards.Count <= 1)
            throw new Refusal("LAST_BOARD", "至少保留一个画板。");
        var idx = index.Boards.FindIndex(b => b.Id == boardId);
        if (idx < 0) throw new Refusal("NOT_FOUND", "找不到指定的画板。");

        var expectedRev = ParseOptionalLong(input, "revision");
        if (expectedRev.HasValue && expectedRev.Value != index.Revision)
            throw new Refusal("STALE", "画板列表已更新，请重试。");

        index.Boards.RemoveAt(idx);
        var path = BoardPath(boardId);
        if (File.Exists(path)) File.Delete(path);
        if (index.ActiveBoardId == boardId)
            index.ActiveBoardId = index.Boards[0].Id;
        index.Revision++;
        SaveIndex(index);
        return Wire(new { revision = index.Revision, activeBoardId = index.ActiveBoardId });
    }

    private JsonElement SetActive(JsonElement input)
    {
        var index = LoadOrInitIndex();
        var boardId = RequiredText(input, "boardId");
        if (!index.Boards.Any(b => b.Id == boardId))
            throw new Refusal("NOT_FOUND", "找不到指定的画板。");
        if (index.ActiveBoardId != boardId)
        {
            index.ActiveBoardId = boardId;
            index.Revision++;
            SaveIndex(index);
        }
        return Wire(new { revision = index.Revision, activeBoardId = index.ActiveBoardId });
    }

    private JsonElement SavePrefs(JsonElement input)
    {
        var index = LoadOrInitIndex();
        if (!input.TryGetProperty("prefs", out var prefs) || prefs.ValueKind != JsonValueKind.Object)
            throw new Refusal("INVALID_PREFS", "偏好设置格式无效。");
        var raw = prefs.GetRawText();
        if (raw.Length > MaxPrefsChars)
            throw new Refusal("TOO_LARGE", "偏好设置超出大小限制。");
        index.Prefs = prefs.Clone();
        index.Revision++;
        SaveIndex(index);
        return Wire(new { revision = index.Revision, prefs = index.Prefs });
    }

    private JsonElement SaveAsset(JsonElement input)
    {
        var rawKey = RequiredText(input, "assetKey");
        if (!ValidAssetKey(rawKey))
            throw new Refusal("INVALID_ASSET_KEY", "资源标识无效。");
        var mime = OptionalText(input, "mime") ?? "application/octet-stream";
        if (mime.Length > 128) mime = "application/octet-stream";

        var uploadId = OptionalText(input, "uploadId");
        var chunk = OptionalText(input, "chunk") ?? "";
        var offset = ParseOptionalNonNegInt(input, "offset") ?? 0;
        var total = ParseOptionalNonNegInt(input, "total") ?? chunk.Length;
        var commit = OptionalBool(input, "commit") ?? true;

        if (total < 0 || total > MaxAssetBase64Chars)
            throw new Refusal("TOO_LARGE", "附件超出大小限制。");

        string base64;
        string finalMime = mime;
        if (offset == 0 && commit && chunk.Length == total && string.IsNullOrEmpty(uploadId))
        {
            base64 = chunk;
        }
        else
        {
            if (string.IsNullOrEmpty(uploadId))
            {
                if (offset != 0) throw new Refusal("BAD_OFFSET", "附件分片偏移无效。");
                if (assetUploads.Count >= MaxUploads) throw new Refusal("BUSY", "正在上传的附件过多。");
                uploadId = NewOpaqueId("au");
                assetUploads[uploadId] = new UploadBuffer(rawKey, total, mime);
            }
            if (!assetUploads.TryGetValue(uploadId, out var buf) || buf.Key != rawKey || buf.Total != total)
                throw new Refusal("BAD_UPLOAD", "附件上传会话已失效。");
            if (offset != buf.Data.Length)
                throw new Refusal("BAD_OFFSET", "附件分片顺序不一致。");
            if (buf.Data.Length + chunk.Length > MaxAssetBase64Chars)
            {
                assetUploads.Remove(uploadId);
                throw new Refusal("TOO_LARGE", "附件超出大小限制。");
            }
            buf.Data.Append(chunk);
            buf.Touched = DateTimeOffset.UtcNow;

            if (!commit)
                return Wire(new { uploadId, assetKey = rawKey });

            if (buf.Data.Length != buf.Total)
            {
                assetUploads.Remove(uploadId);
                throw new Refusal("INCOMPLETE", "附件分片不完整。");
            }
            base64 = buf.Data.ToString();
            finalMime = buf.Mime ?? mime;
            assetUploads.Remove(uploadId);
        }

        byte[] bytes;
        try { bytes = Convert.FromBase64String(base64); }
        catch (FormatException) { throw new Refusal("INVALID_BASE64", "附件编码无效。"); }

        WriteAtomicBytes(AssetBinPath(rawKey), bytes);
        WriteAtomicText(AssetMetaPath(rawKey), JsonSerializer.Serialize(new AssetMeta { Mime = finalMime, Bytes = bytes.LongLength }, DiskJson));
        return Wire(new { assetKey = rawKey, bytes = bytes.LongLength });
    }

    private JsonElement ReadAsset(JsonElement input)
    {
        var rawKey = RequiredText(input, "assetKey");
        if (!ValidAssetKey(rawKey))
            throw new Refusal("INVALID_ASSET_KEY", "资源标识无效。");
        var offset = ParseOptionalNonNegInt(input, "offset") ?? 0;

        var binPath = AssetBinPath(rawKey);
        if (!File.Exists(binPath))
            throw new Refusal("NOT_FOUND", "找不到指定的附件资源。");

        var metaPath = AssetMetaPath(rawKey);
        var mime = "application/octet-stream";
        if (File.Exists(metaPath))
        {
            try
            {
                var meta = JsonSerializer.Deserialize<AssetMeta>(File.ReadAllText(metaPath, Encoding.UTF8), DiskJson);
                if (!string.IsNullOrWhiteSpace(meta?.Mime)) mime = meta.Mime;
            }
            catch { }
        }

        var base64 = Convert.ToBase64String(File.ReadAllBytes(binPath));
        if (offset > base64.Length) offset = base64.Length;
        var len = Math.Min(ChunkOutChars, base64.Length - offset);
        var chunk = base64.Substring(offset, len);
        var next = offset + len < base64.Length ? (int?)(offset + len) : null;

        return Wire(new
        {
            assetKey = rawKey,
            mime,
            chunk,
            offset,
            total = base64.Length,
            next
        });
    }

    // ---- longe.resource.read@1 (Host-trusted read-only resource wiring for Longe Agent) ----

    private async Task<JsonElement> HandleResourceReadAsync(string operation, JsonElement input, CancellationToken stop)
    {
        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadOrInitIndex();
            return operation switch
            {
                "listContainers" => ListContainers(index),
                "listItems" => ListItems(index, OptionalText(input, "containerId")),
                "readContainer" => ReadContainer(index, OptionalText(input, "containerId")),
                "readItem" => ReadItem(index, input),
                "search" => SearchResource(index, input),
                _ => throw new InvalidOperationException($"Unknown resource.read operation: {operation}")
            };
        }
        finally
        {
            gate.Release();
        }
    }

    private JsonElement ListContainers(IndexDoc index)
    {
        var containers = new List<object>();
        var room = ResourceRoom;
        foreach (var b in index.Boards)
        {
            var row = new { id = b.Id, name = b.Name, itemCount = b.CardCount, updatedAt = b.UpdatedAt };
            var size = Utf8WireBytes(row) + 1;
            if (room - size < 0 && containers.Count > 0) break;
            room -= size;
            containers.Add(row);
        }
        return Wire(new { containers });
    }

    private JsonElement ListItems(IndexDoc index, string? containerId)
    {
        if (!ValidId(containerId) || index.Boards.FirstOrDefault(b => b.Id == containerId) is not { } meta)
            return Wire(new { container = (object?)null, items = Array.Empty<object>() });
        var cards = ProjectBoardCards(meta);
        var container = new { id = meta.Id, name = meta.Name, itemCount = cards.Count, updatedAt = meta.UpdatedAt };
        var items = new List<object>();
        var room = ResourceRoom - Utf8WireBytes(container);
        foreach (var c in cards)
        {
            var row = new { id = c.Id, title = c.Title, updatedAt = c.UpdatedAt, digest = c.Digest };
            var size = Utf8WireBytes(row) + 1;
            if (room - size < 0 && items.Count > 0) break;
            room -= size;
            items.Add(row);
        }
        return Wire(new { container, items, sensitivity = "secret" });
    }

    private JsonElement ReadContainer(IndexDoc index, string? containerId)
    {
        if (!ValidId(containerId) || index.Boards.FirstOrDefault(b => b.Id == containerId) is not { } meta)
            return Wire(new { container = (object?)null, items = Array.Empty<object>(), digest = "" });
        var cards = ProjectBoardCards(meta);
        var container = new { id = meta.Id, name = meta.Name, itemCount = cards.Count, updatedAt = meta.UpdatedAt };
        var digest = string.IsNullOrEmpty(meta.Digest) ? Sha256Hex(meta.Id) : meta.Digest;
        var items = new List<object>();
        var room = ResourceRoom - Utf8WireBytes(container) - 256;
        foreach (var c in cards)
        {
            var excerpt = ClipRunes(c.Body, 240);
            var full = new
            {
                id = c.Id,
                title = c.Title,
                body = c.Body,
                excerpt,
                updatedAt = c.UpdatedAt,
                digest = c.Digest,
                truncated = (bool?)null
            };
            var size = Utf8WireBytes(full) + 1;
            if (size <= room)
            {
                room -= size;
                items.Add(full);
                continue;
            }
            var clipped = new
            {
                id = c.Id,
                title = c.Title,
                body = ClipRunes(c.Body, 200) + "\n…（已截断，请按条目分段读取）",
                excerpt = ClipRunes(excerpt, 160),
                updatedAt = c.UpdatedAt,
                digest = c.Digest,
                truncated = (bool?)true
            };
            var clippedSize = Utf8WireBytes(clipped) + 1;
            if (clippedSize > room && items.Count > 0) break;
            room -= clippedSize;
            items.Add(clipped);
        }
        return Wire(new { container, items, digest, sensitivity = "secret" });
    }

    private JsonElement ReadItem(IndexDoc index, JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var itemId = OptionalText(input, "itemId");
        var startCp = ParseOptionalNonNegInt(input, "start") ?? 0;
        var endCp = ParseOptionalNonNegInt(input, "end");
        if (endCp is { } e && e < startCp) throw new InvalidOperationException("bad_range");

        if (!ValidId(containerId) || string.IsNullOrWhiteSpace(itemId) ||
            index.Boards.FirstOrDefault(b => b.Id == containerId) is not { } meta)
            return Wire(new { container = (object?)null, item = (object?)null, digest = "" });

        var cards = ProjectBoardCards(meta);
        var card = cards.FirstOrDefault(c => c.Id == itemId);
        if (card == null)
            return Wire(new { container = (object?)null, item = (object?)null, digest = "" });

        var container = new { id = meta.Id, name = meta.Name, itemCount = cards.Count, updatedAt = meta.UpdatedAt };
        var excerpt = ClipRunes(card.Body, 240);
        var contentDigest = Sha256Hex(card.Title + "\n" + card.Body);
        var (slice, actualStart, actualEnd, totalLength, nextStart) =
            SliceByCodePoints(card.Body, startCp, endCp, 32 * 1024);
        var truncated = actualStart > 0 || nextStart is not null;

        return Wire(new
        {
            container,
            item = new
            {
                id = card.Id,
                title = card.Title,
                body = slice,
                excerpt,
                updatedAt = card.UpdatedAt,
                digest = card.Digest,
                contentDigest,
                truncated = truncated ? (bool?)true : null
            },
            digest = card.Digest,
            range = new { start = actualStart, end = actualEnd },
            totalLength,
            nextStart,
            sensitivity = "secret"
        });
    }

    private JsonElement SearchResource(IndexDoc index, JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var query = OptionalText(input, "query")?.Trim() ?? "";
        if (query.Length == 0 || CountCodePoints(query) > MaxSearchQueryCodePoints)
            throw new InvalidOperationException("bad_query");
        var rawCursor = OptionalText(input, "cursor");
        var startIdx = 0;
        if (!string.IsNullOrEmpty(rawCursor))
        {
            if (rawCursor.Length > MaxSearchCursorLength || !int.TryParse(rawCursor, out startIdx) || startIdx < 0)
                throw new InvalidOperationException("bad_cursor");
        }

        if (!ValidId(containerId) || index.Boards.FirstOrDefault(b => b.Id == containerId) is not { } meta)
            return Wire(new { container = (object?)null, hits = Array.Empty<object>(), nextCursor = (string?)null });

        var cards = ProjectBoardCards(meta);
        var container = new { id = meta.Id, name = meta.Name, itemCount = cards.Count, updatedAt = meta.UpdatedAt };
        var hits = new List<object>();
        string? nextCursor = null;
        var room = ResourceRoom - Utf8WireBytes(container) - 512;

        for (var i = startIdx; i < cards.Count; i++)
        {
            var c = cards[i];
            var hay = c.Title + "\n" + c.Body;
            var pos = hay.IndexOf(query, StringComparison.OrdinalIgnoreCase);
            if (pos < 0) continue;
            var start = Math.Max(0, pos - 40);
            var len = Math.Min(hay.Length - start, query.Length + 120);
            var snippet = hay.Substring(start, len);
            var hit = new
            {
                itemId = c.Id,
                title = c.Title,
                snippet,
                start = 0,
                end = CountCodePoints(c.Body),
                digest = c.Digest
            };
            var size = Utf8WireBytes(hit) + 1;
            if ((hits.Count >= MaxSearchHits || room - size < 0) && hits.Count > 0)
            {
                nextCursor = i.ToString();
                break;
            }
            room -= size;
            hits.Add(hit);
        }
        return Wire(new { container, hits, nextCursor, sensitivity = "secret" });
    }

    private List<CardProjection> ProjectBoardCards(BoardMeta meta)
    {
        var path = BoardPath(meta.Id);
        if (!File.Exists(path)) return [];
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path, Encoding.UTF8));
            var root = doc.RootElement;
            var frameTitles = new Dictionary<string, string>(StringComparer.Ordinal);
            if (root.TryGetProperty("frames", out var framesEl) && framesEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var f in framesEl.EnumerateArray())
                {
                    var fid = OptionalText(f, "id");
                    var ft = OptionalText(f, "title");
                    if (!string.IsNullOrEmpty(fid) && !string.IsNullOrEmpty(ft))
                        frameTitles[fid] = ft;
                }
            }

            var list = new List<CardProjection>();
            if (root.TryGetProperty("cards", out var cardsEl) && cardsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var c in cardsEl.EnumerateArray())
                {
                    var id = OptionalText(c, "id");
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    var kind = OptionalText(c, "kind") ?? "card";
                    var title = OptionalText(c, "title") ?? $"未命名({kind})";
                    var sb = new StringBuilder();
                    var frameId = OptionalText(c, "frameId");
                    if (!string.IsNullOrEmpty(frameId) && frameTitles.TryGetValue(frameId, out var fn))
                        sb.AppendLine($"分区：{fn}");
                    sb.AppendLine($"类型：{kind}");
                    var status = OptionalText(c, "status");
                    if (!string.IsNullOrEmpty(status)) sb.AppendLine($"状态：{status}");
                    var owner = OptionalText(c, "owner");
                    if (!string.IsNullOrEmpty(owner)) sb.AppendLine($"负责人：{owner}");
                    var body = OptionalText(c, "body");
                    if (!string.IsNullOrEmpty(body))
                    {
                        sb.AppendLine();
                        sb.AppendLine(body);
                    }
                    if (c.TryGetProperty("todoItems", out var todos) && todos.ValueKind == JsonValueKind.Array)
                    {
                        sb.AppendLine();
                        foreach (var t in todos.EnumerateArray())
                        {
                            var done = OptionalBool(t, "done") == true ? "x" : " ";
                            var txt = OptionalText(t, "text") ?? "";
                            sb.AppendLine($"- [{done}] {txt}");
                        }
                    }
                    if (c.TryGetProperty("tlItems", out var tls) && tls.ValueKind == JsonValueKind.Array)
                    {
                        sb.AppendLine();
                        foreach (var t in tls.EnumerateArray())
                        {
                            var dt = OptionalText(t, "date") ?? "";
                            var tt = OptionalText(t, "title") ?? "";
                            var desc = OptionalText(t, "desc") ?? "";
                            sb.AppendLine($"- {dt} {tt} {desc}".Trim());
                        }
                    }
                    if (c.TryGetProperty("tasks", out var tasks) && tasks.ValueKind == JsonValueKind.Array)
                    {
                        sb.AppendLine();
                        foreach (var t in tasks.EnumerateArray())
                        {
                            var nm = OptionalText(t, "name") ?? "";
                            var st = OptionalText(t, "start") ?? "";
                            var en = OptionalText(t, "end") ?? "";
                            sb.AppendLine($"- {nm} ({st} ~ {en})");
                        }
                    }
                    var rendered = sb.ToString().Trim();
                    var digest = Sha256Hex($"{meta.Id}:{id}:{title}:{rendered}");
                    list.Add(new CardProjection(id, title, rendered, meta.UpdatedAt, digest));
                }
            }
            return list;
        }
        catch
        {
            return [];
        }
    }

    // ---- Persistence helpers ----

    private IndexDoc LoadOrInitIndex()
    {
        if (File.Exists(indexPath))
        {
            try
            {
                var doc = JsonSerializer.Deserialize<IndexDoc>(File.ReadAllText(indexPath, Encoding.UTF8), DiskJson);
                if (doc != null && doc.Boards != null)
                {
                    if (doc.Boards.Count == 0) EnsureDefaultBoard(doc);
                    if (string.IsNullOrEmpty(doc.ActiveBoardId) || !doc.Boards.Any(b => b.Id == doc.ActiveBoardId))
                        doc.ActiveBoardId = doc.Boards[0].Id;
                    return doc;
                }
            }
            catch { }
        }
        var fresh = new IndexDoc();
        EnsureDefaultBoard(fresh);
        SaveIndex(fresh);
        return fresh;
    }

    private void EnsureDefaultBoard(IndexDoc doc)
    {
        var now = DateTimeOffset.UtcNow.ToString("O");
        var id = "wb-default";
        var empty = EmptyBoardJson();
        if (!File.Exists(BoardPath(id)))
            WriteAtomicText(BoardPath(id), empty);
        doc.Boards.Add(new BoardMeta
        {
            Id = id,
            Name = "默认白板",
            CreatedAt = now,
            UpdatedAt = now,
            CardCount = 0,
            FrameCount = 0,
            EdgeCount = 0,
            Digest = Sha256Hex(empty)
        });
        doc.ActiveBoardId = id;
        doc.Revision = Math.Max(1, doc.Revision);
    }

    private void SaveIndex(IndexDoc doc) =>
        WriteAtomicText(indexPath, JsonSerializer.Serialize(doc, DiskJson));

    private string BoardPath(string boardId) => Path.Combine(boardsDir, boardId + ".json");
    private string AssetBinPath(string key) => Path.Combine(assetsDir, SanitizeFileKey(key) + ".bin");
    private string AssetMetaPath(string key) => Path.Combine(assetsDir, SanitizeFileKey(key) + ".meta.json");

    private static string EmptyBoardJson() => """{"frames":[],"cards":[],"edges":[]}""";

    private static void WriteAtomicText(string path, string content) =>
        WriteAtomicBytes(path, Encoding.UTF8.GetBytes(content));

    private static void WriteAtomicBytes(string path, byte[] bytes)
    {
        var dir = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(dir);
        var tmp = Path.Combine(dir, $".{Path.GetFileName(path)}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                fs.Write(bytes);
                fs.Flush(true);
            }
            File.Move(tmp, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(tmp)) try { File.Delete(tmp); } catch { }
        }
    }

    private void PruneStaleUploads()
    {
        var cutoff = DateTimeOffset.UtcNow - UploadTtl;
        foreach (var k in boardUploads.Where(kv => kv.Value.Touched < cutoff).Select(kv => kv.Key).ToArray())
            boardUploads.Remove(k);
        foreach (var k in assetUploads.Where(kv => kv.Value.Touched < cutoff).Select(kv => kv.Key).ToArray())
            assetUploads.Remove(k);
    }

    private static string NewOpaqueId(string prefix)
    {
        Span<byte> bytes = stackalloc byte[8];
        RandomNumberGenerator.Fill(bytes);
        return $"{prefix}-{Convert.ToHexStringLower(bytes)}";
    }

    private static bool ValidId(string? id)
    {
        if (string.IsNullOrEmpty(id) || id.Length > 64) return false;
        foreach (var ch in id)
            if (!char.IsAsciiLetterOrDigit(ch) && ch is not ('-' or '_')) return false;
        return true;
    }

    private static bool ValidAssetKey(string? key)
    {
        if (string.IsNullOrEmpty(key) || key.Length > 160) return false;
        if (key.Contains("..", StringComparison.Ordinal)) return false;
        foreach (var ch in key)
            if (!char.IsAsciiLetterOrDigit(ch) && ch is not ('-' or '_' or '.' or '/')) return false;
        return true;
    }

    private static string SanitizeFileKey(string key) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)))[..24];

    private static string Sha256Hex(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static int CountArray(JsonElement obj, string prop) =>
        obj.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.Array ? el.GetArrayLength() : 0;

    private static JsonElement Wire(object value) =>
        JsonSerializer.SerializeToElement(value, WireJson);

    private static int Utf8WireBytes(object value) =>
        Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(value, WireJson));

    private static string RequiredText(JsonElement input, string name) =>
        OptionalText(input, name) ?? throw new Refusal("MISSING_FIELD", $"缺少字段 {name}。");

    private static string? OptionalText(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? el.GetString()
            : null;

    private static bool? OptionalBool(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? el.GetBoolean()
            : null;

    private static int? ParseOptionalNonNegInt(JsonElement input, string name)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty(name, out var el)) return null;
        if (el.ValueKind == JsonValueKind.Null) return null;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) && v >= 0) return v;
        throw new Refusal("INVALID_NUMBER", $"字段 {name} 必须是非负整数。");
    }

    private static long? ParseOptionalLong(JsonElement input, string name)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty(name, out var el)) return null;
        if (el.ValueKind == JsonValueKind.Null) return null;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var v)) return v;
        return null;
    }

    private static int CountCodePoints(string text)
    {
        var count = 0;
        for (var i = 0; i < text.Length; i++)
        {
            if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1])) i++;
            count++;
        }
        return count;
    }

    private static string ClipRunes(string text, int maxRunes)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var count = 0;
        for (var i = 0; i < text.Length; i++)
        {
            if (count >= maxRunes) return text[..i] + "…";
            if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1])) i++;
            count++;
        }
        return text;
    }

    private static (string Slice, int ActualStart, int ActualEnd, int TotalLength, int? NextStart) SliceByCodePoints(
        string text, int startCp, int? endCp, int maxUtf8Bytes)
    {
        var total = CountCodePoints(text);
        if (startCp >= total) return ("", total, total, total, null);
        var targetEnd = endCp.HasValue ? Math.Min(endCp.Value, total) : total;

        var utf16Start = 0;
        var cp = 0;
        while (cp < startCp && utf16Start < text.Length)
        {
            if (char.IsHighSurrogate(text[utf16Start]) && utf16Start + 1 < text.Length && char.IsLowSurrogate(text[utf16Start + 1]))
                utf16Start += 2;
            else utf16Start++;
            cp++;
        }

        var utf16End = utf16Start;
        var bytes = 0;
        while (cp < targetEnd && utf16End < text.Length)
        {
            var step = (char.IsHighSurrogate(text[utf16End]) && utf16End + 1 < text.Length && char.IsLowSurrogate(text[utf16End + 1])) ? 2 : 1;
            var charBytes = Encoding.UTF8.GetByteCount(text.AsSpan(utf16End, step));
            if (bytes + charBytes > maxUtf8Bytes && utf16End > utf16Start) break;
            bytes += charBytes;
            utf16End += step;
            cp++;
        }

        var slice = text[utf16Start..utf16End];
        int? nextStart = cp < total ? cp : null;
        return (slice, startCp, cp, total, nextStart);
    }
}

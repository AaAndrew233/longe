using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Longe.AppWorker;

namespace Longe.Calendar.Worker;

/// <summary>
/// D-121, Calendar R-1..R-7. Private-directory storage worker for Longe Calendar:
/// - Monthly daily journal files under <c>days/&lt;YYYY-MM&gt;.json</c>, index at <c>index.json</c>,
///   reminders and Agent-proposed inbox at <c>reminders.json</c>.
/// - Human-readable exports (<c>journal.txt</c>, <c>reminders.txt</c>, <c>calendar.ics</c>) updated atomically
///   on every write for Host R-43 export and offline backup.
/// - Every write uses temp-file + fsync + atomic rename. Every round-trip stays within 64 KiB UTF-8 JSON.
/// </summary>
internal sealed partial class CalendarStore
{
    internal const string ResourceReadInterface = "longe.resource.read@1";
    internal const string ResourceWriteInterface = "longe.resource.write@1";
    internal const string CalendarReminderInterface = "longe.calendar.reminder@1";

    internal const int MaxInboxPending = 50;
    internal const int MaxResourceWriteBytes = 64 * 1024;
    private const int MaxDayBodyChars = 256 * 1024;
    private const int MaxMomentTextChars = 4000;
    private const int MaxMomentsPerDay = 200;
    private const int MaxDayTitleChars = 120;
    private const int MaxTagCount = 16;
    private const int MaxTagChars = 24;
    private const int MaxReminderTitleChars = 160;
    private const int MaxReminderNotesChars = 1000;
    private const int MaxRemindersTotal = 2000;
    private const int MaxAppliedReceipts = 256;
    private const int MaxUploads = 32;
    private const int TextRoom = 36 * 1024;
    private const int ResourceRoom = 46 * 1024;
    private const int MaxSearchHits = 20;
    private const int MaxSearchQueryCodePoints = 256;
    private const int MaxSearchCursorLength = 128;
    private static readonly TimeSpan UploadTtl = TimeSpan.FromMinutes(10);

    private static readonly HashSet<string> AllowedMoods = new(StringComparer.Ordinal)
    {
        "", "calm", "focused", "joy", "tired", "reflective"
    };

    private static readonly HashSet<string> AllowedRecurrence = new(StringComparer.Ordinal)
    {
        "none", "daily", "weekly", "monthly", "yearly", "lunar_yearly"
    };

    private static readonly Regex DatePattern = new(@"^(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$", RegexOptions.Compiled);
    private static readonly Regex MonthPattern = new(@"^(20\d{2})-(0[1-9]|1[0-2])$", RegexOptions.Compiled);
    private static readonly Regex TimePattern = new(@"^([01]\d|2[0-3]):([0-5]\d)$", RegexOptions.Compiled);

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

    private static readonly JsonSerializerOptions StrictReadJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = false,
        AllowTrailingCommas = false,
        ReadCommentHandling = JsonCommentHandling.Disallow
    };

    private sealed class Refusal(string code, string? detail = null) : Exception(code)
    {
        internal string Code => Message;
        internal string? Detail => detail;
    }

    internal sealed class IndexDoc
    {
        public int Schema { get; set; } = 1;
        public long Revision { get; set; }
        public Dictionary<string, DaySummaryMeta> Days { get; set; } = new(StringComparer.Ordinal);
        public List<string>? AppliedReceipts { get; set; }
    }

    internal sealed class DaySummaryMeta
    {
        public string Date { get; set; } = "";
        public string Title { get; set; } = "";
        public string Mood { get; set; } = "";
        public List<string> Tags { get; set; } = [];
        public string Sensitivity { get; set; } = "public";
        public bool HasBody { get; set; }
        public int BodyChars { get; set; }
        public int MomentCount { get; set; }
        public int MemoryLinkCount { get; set; }
        public string Excerpt { get; set; } = "";
        public string UpdatedAt { get; set; } = "";
        public string Digest { get; set; } = "";
    }

    internal sealed class MonthDoc
    {
        public int Schema { get; set; } = 1;
        public string Month { get; set; } = "";
        public Dictionary<string, DayDoc> Days { get; set; } = new(StringComparer.Ordinal);
    }

    internal sealed class DayDoc
    {
        public string Date { get; set; } = "";
        public string Title { get; set; } = "";
        public string Mood { get; set; } = "";
        public List<string> Tags { get; set; } = [];
        public string Sensitivity { get; set; } = "public"; // "public" | "secret"
        public string Body { get; set; } = "";
        public List<MomentDoc> Moments { get; set; } = [];
        public List<MemoryLinkDoc> MemoryLinks { get; set; } = [];
        public string CreatedAt { get; set; } = "";
        public string UpdatedAt { get; set; } = "";
        public string Digest { get; set; } = "";
    }

    internal sealed class MomentDoc
    {
        public string Id { get; set; } = "";
        public string Time { get; set; } = "";
        public string Text { get; set; } = "";
        public string CreatedAt { get; set; } = "";
        public string? MemoryId { get; set; }
    }

    internal sealed class MemoryLinkDoc
    {
        public string MemoryId { get; set; } = "";
        public string Excerpt { get; set; } = "";
        public string Category { get; set; } = "";
        public string? MomentId { get; set; }
        public string LinkedAt { get; set; } = "";
    }

    internal sealed class RemindersFileDoc
    {
        public int Schema { get; set; } = 1;
        public List<ReminderDoc> Items { get; set; } = [];
    }

    internal sealed class ReminderDoc
    {
        public string Id { get; set; } = "";
        public string Title { get; set; } = "";
        public string Date { get; set; } = "";
        public string Time { get; set; } = "";
        public string Notes { get; set; } = "";
        public string Recurrence { get; set; } = "none";
        public int? LunarMonth { get; set; }
        public int? LunarDay { get; set; }
        public bool? LunarLeap { get; set; }
        public string Status { get; set; } = "active"; // "pending" | "active" | "done"
        public string Source { get; set; } = "manual"; // "manual" | "agent" | "imported"
        public string SourceLabel { get; set; } = "我建的";
        public string? SessionPointer { get; set; }
        public string? ExternalId { get; set; }
        public string? DedupeKey { get; set; }
        public string? CallerIdentity { get; set; }
        public string CreatedAt { get; set; } = "";
        public string UpdatedAt { get; set; } = "";
    }

    private sealed class PendingUpload(string date, int total, DateTimeOffset created)
    {
        internal string Date { get; } = date;
        internal int Total { get; } = total;
        internal DateTimeOffset Created { get; } = created;
        internal StringBuilder Buffer { get; } = new(Math.Min(total, 65536));
    }

    private readonly string home;
    private readonly string indexPath;
    private readonly string daysDir;
    private readonly string remindersPath;
    private readonly string readableJournalPath;
    private readonly string readableRemindersPath;
    private readonly string icsPath;
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<string, PendingUpload> uploads = new(StringComparer.Ordinal);

    internal CalendarStore(string home)
    {
        this.home = home;
        indexPath = Path.Combine(home, "index.json");
        daysDir = Path.Combine(home, "days");
        remindersPath = Path.Combine(home, "reminders.json");
        readableJournalPath = Path.Combine(home, "journal.txt");
        readableRemindersPath = Path.Combine(home, "reminders.txt");
        icsPath = Path.Combine(home, "calendar.ics");
        CleanupTempFiles(home);
        CleanupTempFiles(daysDir);
    }

    internal async Task<JsonElement> AnswerAsync(WorkerRequest request, CancellationToken stop)
    {
        var input = request.Input;
        if (request.Interface != null)
        {
            if (request.Interface == ResourceReadInterface)
                return await HandleResourceReadAsync(request.Operation, input, stop).ConfigureAwait(false);
            if (request.Interface == ResourceWriteInterface)
                return await HandleResourceWriteAsync(request.Operation, input, stop).ConfigureAwait(false);
            if (request.Interface == CalendarReminderInterface)
                return await HandleCalendarInterfaceAsync(request.Operation, request.CallerIdentity, request.CallerTrustedProxy, input, stop).ConfigureAwait(false);
            throw new InvalidOperationException(request.Interface);
        }

        try
        {
            return request.Operation switch
            {
                "state" => await StateAsync(input, stop).ConfigureAwait(false),
                "day" => await DayAsync(input, stop).ConfigureAwait(false),
                "saveDay" => await SaveDayAsync(input, stop).ConfigureAwait(false),
                "addMoment" => await AddMomentAsync(input, stop).ConfigureAwait(false),
                "updateMoment" => await UpdateMomentAsync(input, stop).ConfigureAwait(false),
                "recordMemoryLink" => await RecordMemoryLinkAsync(input, stop).ConfigureAwait(false),
                "saveReminder" => await SaveReminderAsync(input, stop).ConfigureAwait(false),
                "resolveInboxReminder" => await ResolveInboxReminderAsync(input, stop).ConfigureAwait(false),
                "deleteReminder" => await DeleteReminderAsync(input, stop).ConfigureAwait(false),
                "search" => await SearchOwnAsync(input, stop).ConfigureAwait(false),
                "rangeDays" => await RangeDaysAsync(input, stop).ConfigureAwait(false),
                "exportIcs" => await ExportIcsAsync(input, stop).ConfigureAwait(false),
                _ => throw new InvalidOperationException(request.Operation)
            };
        }
        catch (Refusal refusal)
        {
            return Wire(new { refused = refusal.Code, detail = refusal.Detail });
        }
    }

    // ---- Own-page operations ----

    private async Task<JsonElement> StateAsync(JsonElement input, CancellationToken stop)
    {
        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndexForRead();
            var remFile = LoadRemindersForRead();
            var year = OptionalInt(input, "year", DateTime.Now.Year);
            var month = OptionalInt(input, "month", DateTime.Now.Month);
            if (year is < 2000 or > 2099) year = DateTime.Now.Year;
            if (month is < 1 or > 12) month = DateTime.Now.Month;
            var monthPrefix = $"{year:0000}-{month:00}-";
            var yearPrefix = $"{year:0000}-";

            var monthDays = index.Days.Values
                .Where(d => d.Date.StartsWith(monthPrefix, StringComparison.Ordinal))
                .OrderBy(d => d.Date, StringComparer.Ordinal)
                .Select(d => new
                {
                    date = d.Date,
                    title = d.Title,
                    mood = d.Mood,
                    tags = d.Tags,
                    sensitivity = d.Sensitivity,
                    hasBody = d.HasBody,
                    bodyChars = d.BodyChars,
                    momentCount = d.MomentCount,
                    memoryLinkCount = d.MemoryLinkCount,
                    excerpt = d.Excerpt,
                    updatedAt = d.UpdatedAt
                })
                .ToArray();

            var yearHeatmap = index.Days.Values
                .Where(d => d.Date.StartsWith(yearPrefix, StringComparison.Ordinal) && (d.HasBody || d.MomentCount > 0))
                .OrderBy(d => d.Date, StringComparer.Ordinal)
                .Select(d => new
                {
                    date = d.Date,
                    score = Math.Min(4, (d.HasBody ? (d.BodyChars > 300 ? 3 : 2) : 0) + (d.MomentCount > 0 ? 1 : 0)),
                    mem = d.MemoryLinkCount > 0 ? 1 : 0
                })
                .ToArray();

            var pending = new List<object>();
            var active = new List<object>();
            var room = ResourceRoom - Utf8WireBytes(monthDays) - Utf8WireBytes(yearHeatmap) - 2048;
            foreach (var r in remFile.Items.Where(x => x.Status == "pending").OrderByDescending(x => x.CreatedAt, StringComparer.Ordinal))
            {
                var dto = ProjectReminder(r);
                var sz = Utf8WireBytes(dto) + 1;
                if (room - sz < 0 && pending.Count > 0) break;
                room -= sz;
                pending.Add(dto);
            }
            foreach (var r in remFile.Items.Where(x => x.Status != "pending")
                .OrderBy(x => x.Status == "done" ? 1 : 0)
                .ThenBy(x => x.Date, StringComparer.Ordinal)
                .ThenBy(x => x.Time, StringComparer.Ordinal))
            {
                var dto = ProjectReminder(r);
                var sz = Utf8WireBytes(dto) + 1;
                if (room - sz < 0 && active.Count > 0) break;
                room -= sz;
                active.Add(dto);
            }

            var totalDaysWithLogs = index.Days.Values.Count(d => d.HasBody || d.MomentCount > 0);
            var totalMoments = index.Days.Values.Sum(d => d.MomentCount);
            var totalMemoryLinks = index.Days.Values.Sum(d => d.MemoryLinkCount);
            var activeReminderCount = remFile.Items.Count(r => r.Status == "active");
            var pendingInboxCount = remFile.Items.Count(r => r.Status == "pending");

            return Wire(new
            {
                revision = index.Revision,
                year,
                month,
                monthDays,
                yearHeatmap,
                reminders = active,
                pendingReminders = pending,
                stats = new
                {
                    totalDaysWithLogs,
                    totalMoments,
                    totalMemoryLinks,
                    activeReminderCount,
                    pendingInboxCount
                }
            });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> DayAsync(JsonElement input, CancellationToken stop)
    {
        var date = NormalizeDate(RequiredText(input, "date"));
        var from = OptionalInt(input, "from", 0);
        if (from < 0) throw new Refusal("bad_input", "偏移量无效。");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndexForRead();
            var monthDoc = LoadMonthForRead(date[..7]);
            monthDoc.Days.TryGetValue(date, out var day);
            var remFile = LoadRemindersForRead();

            var body = day?.Body ?? "";
            var totalLength = body.Length;
            var start = Math.Min(from, totalLength);
            var slice = SliceUtf16ForWire(body, start, TextRoom, out var next);

            // Same day in previous/other years ("那年今日", T-10).
            var mdSuffix = date[4..]; // "-MM-DD"
            var sameDayHistory = index.Days.Values
                .Where(d => d.Date != date && d.Date.EndsWith(mdSuffix, StringComparison.Ordinal) && (d.HasBody || d.MomentCount > 0))
                .OrderByDescending(d => d.Date, StringComparer.Ordinal)
                .Take(10)
                .Select(d => new
                {
                    date = d.Date,
                    title = d.Title,
                    mood = d.Mood,
                    excerpt = d.Excerpt,
                    momentCount = d.MomentCount,
                    bodyChars = d.BodyChars
                })
                .ToArray();

            var dayReminders = remFile.Items
                .Where(r => r.Status != "pending" && ReminderMatchesDate(r, date))
                .OrderBy(r => r.Status == "done" ? 1 : 0)
                .ThenBy(r => r.Time, StringComparer.Ordinal)
                .Select(ProjectReminder)
                .ToArray();

            var dayView = day == null
                ? new
                {
                    date,
                    title = "",
                    mood = "",
                    tags = Array.Empty<string>(),
                    sensitivity = "public",
                    moments = Array.Empty<object>(),
                    memoryLinks = Array.Empty<object>(),
                    createdAt = "",
                    updatedAt = "",
                    digest = ""
                }
                : new
                {
                    date = day.Date,
                    title = day.Title,
                    mood = day.Mood,
                    tags = day.Tags.ToArray(),
                    sensitivity = NormalizeSensitivity(day.Sensitivity),
                    moments = day.Moments.Select(m => (object)new
                    {
                        id = m.Id,
                        time = m.Time,
                        text = m.Text,
                        createdAt = m.CreatedAt,
                        memoryId = m.MemoryId
                    }).ToArray(),
                    memoryLinks = day.MemoryLinks.Select(l => (object)new
                    {
                        memoryId = l.MemoryId,
                        excerpt = l.Excerpt,
                        category = l.Category,
                        momentId = l.MomentId,
                        linkedAt = l.LinkedAt
                    }).ToArray(),
                    createdAt = day.CreatedAt,
                    updatedAt = day.UpdatedAt,
                    digest = day.Digest
                };

            return Wire(new
            {
                revision = index.Revision,
                day = dayView,
                body = slice,
                next,
                totalLength,
                sameDayHistory,
                reminders = dayReminders
            });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> SaveDayAsync(JsonElement input, CancellationToken stop)
    {
        var date = NormalizeDate(RequiredText(input, "date"));
        var expectedRev = RequiredLong(input, "revision");
        var chunk = OptionalText(input, "chunk");
        var bodyDirect = OptionalText(input, "body");
        var commit = OptionalBool(input, "commit", true);
        var uploadId = OptionalText(input, "uploadId");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            PruneStaleUploads();
            var index = LoadIndex();
            if (index.Revision != expectedRev)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            string finalBody;
            if (chunk != null)
            {
                var offset = OptionalInt(input, "offset", 0);
                var total = OptionalInt(input, "total", chunk.Length);
                if (offset < 0 || total < 0 || total > MaxDayBodyChars || offset + chunk.Length > total)
                    throw new Refusal("bad_input", "正文分段范围超出上限。");

                PendingUpload upload;
                if (string.IsNullOrEmpty(uploadId))
                {
                    if (offset != 0) throw new Refusal("bad_input", "缺少上传编号。");
                    if (uploads.Count >= MaxUploads) throw new Refusal("busy", "正在保存的分段过多，请稍后再试。");
                    uploadId = "up_" + Guid.NewGuid().ToString("N")[..16];
                    upload = new PendingUpload(date, total, DateTimeOffset.UtcNow);
                    uploads[uploadId] = upload;
                }
                else
                {
                    if (!uploads.TryGetValue(uploadId, out upload!) || upload.Date != date || upload.Total != total)
                        throw new Refusal("bad_input", "上传编号无效或已过期。");
                }
                if (upload.Buffer.Length != offset)
                    throw new Refusal("bad_input", "正文分段顺序不连续。");
                upload.Buffer.Append(chunk);
                if (!commit)
                {
                    return Wire(new { revision = index.Revision, uploadId });
                }
                if (upload.Buffer.Length != total)
                    throw new Refusal("bad_input", "正文分段尚未完整到达。");
                finalBody = upload.Buffer.ToString();
                uploads.Remove(uploadId);
            }
            else
            {
                finalBody = bodyDirect ?? "";
                if (finalBody.Length > MaxDayBodyChars)
                    throw new Refusal("too_large", "单日日志正文超出 256 KiB 上限。");
            }

            var monthKey = date[..7];
            var monthDoc = LoadMonth(monthKey);
            if (!monthDoc.Days.TryGetValue(date, out var day))
            {
                day = new DayDoc { Date = date, CreatedAt = NowIso() };
                monthDoc.Days[date] = day;
            }

            if (input.TryGetProperty("title", out var titleEl) && titleEl.ValueKind == JsonValueKind.String)
                day.Title = SanitizeInline(titleEl.GetString() ?? "", MaxDayTitleChars);
            if (input.TryGetProperty("mood", out var moodEl) && moodEl.ValueKind == JsonValueKind.String)
            {
                var mood = (moodEl.GetString() ?? "").Trim();
                if (!AllowedMoods.Contains(mood)) throw new Refusal("bad_input", "情绪标记无效。");
                day.Mood = mood;
            }
            if (input.TryGetProperty("sensitivity", out var sensEl) && sensEl.ValueKind == JsonValueKind.String)
            {
                var sens = (sensEl.GetString() ?? "").Trim().ToLowerInvariant();
                if (sens is not ("public" or "secret")) throw new Refusal("bad_input", "密级设置无效。");
                day.Sensitivity = sens;
            }
            if (input.TryGetProperty("tags", out var tagsEl) && tagsEl.ValueKind == JsonValueKind.Array)
            {
                var tags = new List<string>();
                foreach (var t in tagsEl.EnumerateArray())
                {
                    if (t.ValueKind != JsonValueKind.String) continue;
                    var clean = SanitizeInline(t.GetString() ?? "", MaxTagChars).TrimStart('#').Trim();
                    if (clean.Length > 0 && !tags.Contains(clean, StringComparer.Ordinal))
                        tags.Add(clean);
                    if (tags.Count >= MaxTagCount) break;
                }
                day.Tags = tags;
            }

            day.Body = NormalizeNewlines(finalBody);
            day.UpdatedAt = NowIso();
            if (string.IsNullOrEmpty(day.CreatedAt)) day.CreatedAt = day.UpdatedAt;
            day.Digest = ComputeDayDigest(day);

            if (IsDayEmpty(day))
            {
                monthDoc.Days.Remove(date);
                index.Days.Remove(date);
            }
            else
            {
                index.Days[date] = BuildDaySummary(day);
            }

            WriteMonthAtomic(monthDoc);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, LoadRemindersForRead());

            return Wire(new
            {
                revision = index.Revision,
                day = BuildDayMetaWire(day)
            });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> AddMomentAsync(JsonElement input, CancellationToken stop)
    {
        var date = NormalizeDate(RequiredText(input, "date"));
        var text = NormalizeNewlines(RequiredText(input, "text")).Trim();
        if (text.Length == 0 || text.Length > MaxMomentTextChars)
            throw new Refusal("bad_input", "闪念正文不能为空且不超过 4000 字。");
        var time = OptionalText(input, "time")?.Trim();
        if (string.IsNullOrEmpty(time)) time = DateTime.Now.ToString("HH:mm", CultureInfo.InvariantCulture);
        if (!TimePattern.IsMatch(time)) throw new Refusal("bad_input", "闪念时间格式应为 HH:mm。");
        var expectedRev = RequiredLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (index.Revision != expectedRev)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var monthDoc = LoadMonth(date[..7]);
            if (!monthDoc.Days.TryGetValue(date, out var day))
            {
                day = new DayDoc { Date = date, CreatedAt = NowIso() };
                monthDoc.Days[date] = day;
            }
            if (day.Moments.Count >= MaxMomentsPerDay)
                throw new Refusal("limit", "单日闪念数量已达上限（200 条）。");

            var now = NowIso();
            var moment = new MomentDoc
            {
                Id = "mom_" + Guid.NewGuid().ToString("N")[..12],
                Time = time,
                Text = text,
                CreatedAt = now
            };
            day.Moments.Add(moment);
            day.UpdatedAt = now;
            day.Digest = ComputeDayDigest(day);
            index.Days[date] = BuildDaySummary(day);

            WriteMonthAtomic(monthDoc);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, LoadRemindersForRead());

            return Wire(new
            {
                revision = index.Revision,
                moment = new { id = moment.Id, time = moment.Time, text = moment.Text, createdAt = moment.CreatedAt, memoryId = moment.MemoryId },
                day = BuildDayMetaWire(day)
            });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> UpdateMomentAsync(JsonElement input, CancellationToken stop)
    {
        var date = NormalizeDate(RequiredText(input, "date"));
        var momentId = RequiredText(input, "momentId");
        var deleted = OptionalBool(input, "deleted", false);
        var text = OptionalText(input, "text");
        var expectedRev = RequiredLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (index.Revision != expectedRev)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var monthDoc = LoadMonth(date[..7]);
            if (!monthDoc.Days.TryGetValue(date, out var day))
                throw new Refusal("not_found", "未找到该日日志。");
            var idx = day.Moments.FindIndex(m => m.Id == momentId);
            if (idx < 0) throw new Refusal("not_found", "未找到该条闪念。");

            if (deleted)
            {
                day.Moments.RemoveAt(idx);
            }
            else
            {
                var clean = NormalizeNewlines(text ?? "").Trim();
                if (clean.Length == 0 || clean.Length > MaxMomentTextChars)
                    throw new Refusal("bad_input", "闪念正文不能为空且不超过 4000 字。");
                day.Moments[idx].Text = clean;
            }
            day.UpdatedAt = NowIso();
            day.Digest = ComputeDayDigest(day);

            if (IsDayEmpty(day))
            {
                monthDoc.Days.Remove(date);
                index.Days.Remove(date);
            }
            else
            {
                index.Days[date] = BuildDaySummary(day);
            }

            WriteMonthAtomic(monthDoc);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, LoadRemindersForRead());

            return Wire(new { revision = index.Revision, day = BuildDayMetaWire(day) });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> RecordMemoryLinkAsync(JsonElement input, CancellationToken stop)
    {
        var date = NormalizeDate(RequiredText(input, "date"));
        var memoryId = SanitizeInline(RequiredText(input, "memoryId"), 96);
        var excerpt = SanitizeInline(OptionalText(input, "excerpt") ?? "", 200);
        var category = SanitizeInline(OptionalText(input, "category") ?? "context", 32);
        var momentId = OptionalText(input, "momentId");
        var expectedRev = OptionalLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (expectedRev.HasValue && index.Revision != expectedRev.Value)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var monthDoc = LoadMonth(date[..7]);
            if (!monthDoc.Days.TryGetValue(date, out var day))
            {
                day = new DayDoc { Date = date, CreatedAt = NowIso() };
                monthDoc.Days[date] = day;
            }

            if (!day.MemoryLinks.Any(l => l.MemoryId == memoryId))
            {
                day.MemoryLinks.Add(new MemoryLinkDoc
                {
                    MemoryId = memoryId,
                    Excerpt = excerpt,
                    Category = category,
                    MomentId = string.IsNullOrWhiteSpace(momentId) ? null : momentId.Trim(),
                    LinkedAt = NowIso()
                });
            }
            if (!string.IsNullOrWhiteSpace(momentId))
            {
                var m = day.Moments.FirstOrDefault(x => x.Id == momentId.Trim());
                if (m != null) m.MemoryId = memoryId;
            }

            day.UpdatedAt = NowIso();
            day.Digest = ComputeDayDigest(day);
            index.Days[date] = BuildDaySummary(day);

            WriteMonthAtomic(monthDoc);
            index.Revision++;
            WriteIndexAtomic(index);

            return Wire(new { revision = index.Revision, day = BuildDayMetaWire(day) });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> SaveReminderAsync(JsonElement input, CancellationToken stop)
    {
        var id = OptionalText(input, "id")?.Trim();
        var title = SanitizeInline(RequiredText(input, "title"), MaxReminderTitleChars);
        if (title.Length == 0) throw new Refusal("bad_input", "提醒标题不能为空。");
        var date = NormalizeDate(RequiredText(input, "date"));
        var time = (OptionalText(input, "time") ?? "").Trim();
        if (time.Length > 0 && !TimePattern.IsMatch(time))
            throw new Refusal("bad_input", "提醒时间格式应为 HH:mm。");
        var notes = NormalizeNewlines(OptionalText(input, "notes") ?? "").Trim();
        if (notes.Length > MaxReminderNotesChars)
            throw new Refusal("bad_input", "提醒备注不能超过 1000 字。");
        var recurrence = (OptionalText(input, "recurrence") ?? "none").Trim();
        if (!AllowedRecurrence.Contains(recurrence))
            throw new Refusal("bad_input", "重复规则无效。");
        var status = (OptionalText(input, "status") ?? "active").Trim();
        if (status is not ("active" or "done"))
            throw new Refusal("bad_input", "提醒状态仅支持 active 或 done。");
        var lunarMonth = OptionalNullableInt(input, "lunarMonth");
        var lunarDay = OptionalNullableInt(input, "lunarDay");
        var lunarLeap = OptionalNullableBool(input, "lunarLeap");
        if (recurrence == "lunar_yearly")
        {
            if (lunarMonth is null or < 1 or > 12 || lunarDay is null or < 1 or > 30)
                throw new Refusal("bad_input", "农历每年重复需要有效的农历月日。");
        }
        else
        {
            lunarMonth = null;
            lunarDay = null;
            lunarLeap = null;
        }
        var expectedRev = RequiredLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (index.Revision != expectedRev)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var remFile = LoadReminders();
            var now = NowIso();
            ReminderDoc target;
            if (!string.IsNullOrEmpty(id))
            {
                target = remFile.Items.FirstOrDefault(r => r.Id == id)
                    ?? throw new Refusal("not_found", "未找到该条提醒。");
                target.Title = title;
                target.Date = date;
                target.Time = time;
                target.Notes = notes;
                target.Recurrence = recurrence;
                target.LunarMonth = lunarMonth;
                target.LunarDay = lunarDay;
                target.LunarLeap = lunarLeap;
                target.Status = status;
                target.UpdatedAt = now;
            }
            else
            {
                if (remFile.Items.Count >= MaxRemindersTotal)
                    throw new Refusal("limit", "提醒数量已达上限。");
                target = new ReminderDoc
                {
                    Id = "rem_" + Guid.NewGuid().ToString("N")[..12],
                    Title = title,
                    Date = date,
                    Time = time,
                    Notes = notes,
                    Recurrence = recurrence,
                    LunarMonth = lunarMonth,
                    LunarDay = lunarDay,
                    LunarLeap = lunarLeap,
                    Status = status,
                    Source = "manual",
                    SourceLabel = "我建的",
                    CreatedAt = now,
                    UpdatedAt = now
                };
                remFile.Items.Add(target);
            }

            WriteRemindersAtomic(remFile);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, remFile);

            return Wire(new { revision = index.Revision, reminder = ProjectReminder(target) });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> ResolveInboxReminderAsync(JsonElement input, CancellationToken stop)
    {
        var id = RequiredText(input, "id").Trim();
        var action = RequiredText(input, "action").Trim();
        if (action is not ("accept" or "dismiss"))
            throw new Refusal("bad_input", "操作仅支持 accept 或 dismiss。");
        var expectedRev = OptionalLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (expectedRev.HasValue && index.Revision != expectedRev.Value)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var remFile = LoadReminders();
            var idx = remFile.Items.FindIndex(r => r.Id == id);
            if (idx < 0) throw new Refusal("not_found", "未找到该条待收提醒。");
            var item = remFile.Items[idx];

            if (action == "dismiss")
            {
                remFile.Items.RemoveAt(idx);
                WriteRemindersAtomic(remFile);
                index.Revision++;
                WriteIndexAtomic(index);
                WriteReadableExportsAtomic(index, remFile);
                return Wire(new { revision = index.Revision, status = "dismissed" });
            }

            // Accept (optionally with edited fields).
            if (input.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String)
            {
                var t = SanitizeInline(tEl.GetString() ?? "", MaxReminderTitleChars);
                if (t.Length > 0) item.Title = t;
            }
            if (input.TryGetProperty("date", out var dEl) && dEl.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(dEl.GetString()))
                item.Date = NormalizeDate(dEl.GetString()!);
            if (input.TryGetProperty("time", out var tmEl) && tmEl.ValueKind == JsonValueKind.String)
            {
                var tm = (tmEl.GetString() ?? "").Trim();
                if (tm.Length == 0 || TimePattern.IsMatch(tm)) item.Time = tm;
            }
            if (input.TryGetProperty("notes", out var nEl) && nEl.ValueKind == JsonValueKind.String)
            {
                var n = NormalizeNewlines(nEl.GetString() ?? "").Trim();
                if (n.Length <= MaxReminderNotesChars) item.Notes = n;
            }
            if (input.TryGetProperty("recurrence", out var rEl) && rEl.ValueKind == JsonValueKind.String)
            {
                var rec = (rEl.GetString() ?? "none").Trim();
                if (AllowedRecurrence.Contains(rec)) item.Recurrence = rec;
            }
            item.Status = "active";
            item.UpdatedAt = NowIso();

            WriteRemindersAtomic(remFile);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, remFile);

            return Wire(new { revision = index.Revision, status = "accepted", reminder = ProjectReminder(item) });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> DeleteReminderAsync(JsonElement input, CancellationToken stop)
    {
        var id = RequiredText(input, "id").Trim();
        var expectedRev = RequiredLong(input, "revision");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndex();
            if (index.Revision != expectedRev)
                throw new Refusal("STALE", "日历内容已在别处更新，请刷新后重试。");

            var remFile = LoadReminders();
            var removed = remFile.Items.RemoveAll(r => r.Id == id);
            if (removed == 0) throw new Refusal("not_found", "未找到该条提醒。");

            WriteRemindersAtomic(remFile);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, remFile);

            return Wire(new { revision = index.Revision });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> SearchOwnAsync(JsonElement input, CancellationToken stop)
    {
        var query = (OptionalText(input, "query") ?? "").Trim();
        var fromDate = OptionalText(input, "fromDate")?.Trim();
        var toDate = OptionalText(input, "toDate")?.Trim();
        if (fromDate is { Length: > 0 }) fromDate = NormalizeDate(fromDate);
        if (toDate is { Length: > 0 }) toDate = NormalizeDate(toDate);
        if (query.Length == 0 && string.IsNullOrEmpty(fromDate) && string.IsNullOrEmpty(toDate))
            return Wire(new { hits = Array.Empty<object>(), reminders = Array.Empty<object>() });

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndexForRead();
            var remFile = LoadRemindersForRead();
            var hits = new List<object>();
            var room = ResourceRoom - 2048;

            var candidateDates = index.Days.Values
                .Where(d => (string.IsNullOrEmpty(fromDate) || string.CompareOrdinal(d.Date, fromDate) >= 0) &&
                            (string.IsNullOrEmpty(toDate) || string.CompareOrdinal(d.Date, toDate) <= 0))
                .OrderByDescending(d => d.Date, StringComparer.Ordinal)
                .ToArray();

            var monthCache = new Dictionary<string, MonthDoc>(StringComparer.Ordinal);
            foreach (var meta in candidateDates)
            {
                var monthKey = meta.Date[..7];
                if (!monthCache.TryGetValue(monthKey, out var monthDoc))
                {
                    monthDoc = LoadMonthForRead(monthKey);
                    monthCache[monthKey] = monthDoc;
                }
                if (!monthDoc.Days.TryGetValue(meta.Date, out var day)) continue;
                var full = RenderDayPlainText(day);
                var matched = query.Length == 0 ||
                    day.Title.Contains(query, StringComparison.OrdinalIgnoreCase) ||
                    day.Tags.Any(t => t.Contains(query, StringComparison.OrdinalIgnoreCase)) ||
                    full.Contains(query, StringComparison.OrdinalIgnoreCase);
                if (!matched) continue;

                var snippet = query.Length > 0 ? ExtractSnippet(full, query, 220) : ClipRunes(full, 220);
                var row = new
                {
                    date = day.Date,
                    title = day.Title,
                    mood = day.Mood,
                    tags = day.Tags.ToArray(),
                    sensitivity = NormalizeSensitivity(day.Sensitivity),
                    snippet,
                    momentCount = day.Moments.Count,
                    memoryLinkCount = day.MemoryLinks.Count
                };
                var sz = Utf8WireBytes(row) + 1;
                if (hits.Count >= 40 || (room - sz < 0 && hits.Count > 0)) break;
                room -= sz;
                hits.Add(row);
            }

            var matchedReminders = new List<object>();
            if (query.Length > 0)
            {
                foreach (var r in remFile.Items.Where(r =>
                    r.Title.Contains(query, StringComparison.OrdinalIgnoreCase) ||
                    r.Notes.Contains(query, StringComparison.OrdinalIgnoreCase)).Take(20))
                {
                    var dto = ProjectReminder(r);
                    var sz = Utf8WireBytes(dto) + 1;
                    if (room - sz < 0 && matchedReminders.Count > 0) break;
                    room -= sz;
                    matchedReminders.Add(dto);
                }
            }

            return Wire(new { hits, reminders = matchedReminders });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> RangeDaysAsync(JsonElement input, CancellationToken stop)
    {
        var fromDate = NormalizeDate(RequiredText(input, "fromDate"));
        var toDate = NormalizeDate(RequiredText(input, "toDate"));
        if (string.CompareOrdinal(fromDate, toDate) > 0)
            (fromDate, toDate) = (toDate, fromDate);
        var includeSecret = OptionalBool(input, "includeSecret", false);

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndexForRead();
            var items = new List<object>();
            var skippedSecret = 0;
            var room = ResourceRoom - 1024;
            var monthCache = new Dictionary<string, MonthDoc>(StringComparer.Ordinal);

            foreach (var meta in index.Days.Values
                .Where(d => string.CompareOrdinal(d.Date, fromDate) >= 0 && string.CompareOrdinal(d.Date, toDate) <= 0)
                .OrderBy(d => d.Date, StringComparer.Ordinal))
            {
                if (!includeSecret && NormalizeSensitivity(meta.Sensitivity) == "secret")
                {
                    skippedSecret++;
                    continue;
                }
                var monthKey = meta.Date[..7];
                if (!monthCache.TryGetValue(monthKey, out var monthDoc))
                {
                    monthDoc = LoadMonthForRead(monthKey);
                    monthCache[monthKey] = monthDoc;
                }
                if (!monthDoc.Days.TryGetValue(meta.Date, out var day) || IsDayEmpty(day)) continue;

                var text = RenderDayPlainText(day);
                var clipped = ClipUtf8(text, 6000);
                var row = new
                {
                    date = day.Date,
                    title = day.Title,
                    mood = day.Mood,
                    tags = day.Tags.ToArray(),
                    sensitivity = NormalizeSensitivity(day.Sensitivity),
                    text = clipped,
                    truncated = clipped.Length < text.Length ? (bool?)true : null
                };
                var sz = Utf8WireBytes(row) + 1;
                if (room - sz < 0 && items.Count > 0) break;
                room -= sz;
                items.Add(row);
            }

            return Wire(new { fromDate, toDate, days = items, skippedSecret });
        }
        finally { gate.Release(); }
    }

    private async Task<JsonElement> ExportIcsAsync(JsonElement input, CancellationToken stop)
    {
        var from = OptionalInt(input, "from", 0);
        if (from < 0) throw new Refusal("bad_input", "偏移量无效。");

        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var remFile = LoadRemindersForRead();
            var full = BuildIcsContent(remFile);
            var start = Math.Min(from, full.Length);
            var slice = SliceUtf16ForWire(full, start, TextRoom, out var next);
            return Wire(new { text = slice, next, totalLength = full.Length });
        }
        finally { gate.Release(); }
    }

    // ---- Helpers & Persistence ----

    private static object BuildDayMetaWire(DayDoc day) => new
    {
        date = day.Date,
        title = day.Title,
        mood = day.Mood,
        tags = day.Tags.ToArray(),
        sensitivity = NormalizeSensitivity(day.Sensitivity),
        hasBody = !string.IsNullOrWhiteSpace(day.Body),
        bodyChars = day.Body.Length,
        momentCount = day.Moments.Count,
        memoryLinkCount = day.MemoryLinks.Count,
        updatedAt = day.UpdatedAt,
        digest = day.Digest
    };

    private static object ProjectReminder(ReminderDoc r) => new
    {
        id = r.Id,
        title = r.Title,
        date = r.Date,
        time = r.Time,
        notes = r.Notes,
        recurrence = r.Recurrence,
        lunarMonth = r.LunarMonth,
        lunarDay = r.LunarDay,
        lunarLeap = r.LunarLeap,
        status = r.Status,
        source = r.Source,
        sourceLabel = r.SourceLabel,
        sessionPointer = r.SessionPointer,
        externalId = r.ExternalId,
        dedupeKey = r.DedupeKey,
        createdAt = r.CreatedAt,
        updatedAt = r.UpdatedAt
    };

    private static bool ReminderMatchesDate(ReminderDoc r, string targetDate)
    {
        if (r.Date == targetDate) return true;
        if (string.CompareOrdinal(targetDate, r.Date) < 0) return false;
        if (!DateOnly.TryParseExact(r.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var origin) ||
            !DateOnly.TryParseExact(targetDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var target))
            return false;

        return r.Recurrence switch
        {
            "daily" => true,
            "weekly" => origin.DayOfWeek == target.DayOfWeek,
            "monthly" => target.Day == Math.Min(origin.Day, DateTime.DaysInMonth(target.Year, target.Month)),
            "yearly" => target.Month == origin.Month && target.Day == Math.Min(origin.Day, DateTime.DaysInMonth(target.Year, target.Month)),
            "lunar_yearly" => MatchesLunarYearly(r, target),
            _ => false
        };
    }

    private static bool MatchesLunarYearly(ReminderDoc r, DateOnly target)
    {
        if (r.LunarMonth is not { } lm || r.LunarDay is not { } ld) return false;
        try
        {
            var cal = new ChineseLunisolarCalendar();
            var dt = target.ToDateTime(TimeOnly.MinValue);
            if (dt < cal.MinSupportedDateTime || dt > cal.MaxSupportedDateTime) return false;
            var lunarYear = cal.GetYear(dt);
            var rawMonth = cal.GetMonth(dt);
            var leapMonth = cal.GetLeapMonth(lunarYear);
            var isLeap = false;
            var month = rawMonth;
            if (leapMonth > 0)
            {
                if (rawMonth == leapMonth) { isLeap = true; month = rawMonth - 1; }
                else if (rawMonth > leapMonth) { month = rawMonth - 1; }
            }
            var day = cal.GetDayOfMonth(dt);
            if (month != lm) return false;
            if (r.LunarLeap == true && !isLeap) return false;
            if (r.LunarLeap != true && isLeap) return false;
            var daysInMonth = cal.GetDaysInMonth(lunarYear, rawMonth);
            return day == Math.Min(ld, daysInMonth);
        }
        catch { return false; }
    }

    private static bool IsDayEmpty(DayDoc day) =>
        string.IsNullOrWhiteSpace(day.Title) &&
        string.IsNullOrWhiteSpace(day.Body) &&
        string.IsNullOrWhiteSpace(day.Mood) &&
        day.Tags.Count == 0 &&
        day.Moments.Count == 0 &&
        day.MemoryLinks.Count == 0 &&
        NormalizeSensitivity(day.Sensitivity) == "public";

    private static DaySummaryMeta BuildDaySummary(DayDoc day)
    {
        var plain = RenderDayPlainText(day);
        return new DaySummaryMeta
        {
            Date = day.Date,
            Title = day.Title,
            Mood = day.Mood,
            Tags = [.. day.Tags],
            Sensitivity = NormalizeSensitivity(day.Sensitivity),
            HasBody = !string.IsNullOrWhiteSpace(day.Body),
            BodyChars = day.Body.Length,
            MomentCount = day.Moments.Count,
            MemoryLinkCount = day.MemoryLinks.Count,
            Excerpt = ClipRunes(plain, 120),
            UpdatedAt = day.UpdatedAt,
            Digest = day.Digest
        };
    }

    private static string RenderDayPlainText(DayDoc day)
    {
        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(day.Title)) sb.AppendLine(day.Title);
        if (day.Tags.Count > 0) sb.AppendLine(string.Join(" ", day.Tags.Select(t => "#" + t)));
        if (day.Moments.Count > 0)
        {
            foreach (var m in day.Moments)
                sb.Append('[').Append(m.Time).Append("] ").AppendLine(m.Text);
        }
        if (!string.IsNullOrWhiteSpace(day.Body))
        {
            if (sb.Length > 0) sb.AppendLine();
            sb.Append(day.Body);
        }
        return sb.ToString().Trim();
    }

    private static string ComputeDayDigest(DayDoc day)
    {
        var sb = new StringBuilder();
        sb.Append(day.Date).Append('\n').Append(day.Title).Append('\n').Append(day.Mood).Append('\n')
          .Append(string.Join(",", day.Tags)).Append('\n').Append(NormalizeSensitivity(day.Sensitivity)).Append('\n')
          .Append(day.Body).Append('\n');
        foreach (var m in day.Moments)
            sb.Append(m.Id).Append('|').Append(m.Time).Append('|').Append(m.Text).Append('|').Append(m.MemoryId ?? "").Append('\n');
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())));
    }

    private static string NormalizeSensitivity(string? s) =>
        string.Equals(s?.Trim(), "secret", StringComparison.OrdinalIgnoreCase) ? "secret" : "public";

    private static string NormalizeDate(string raw)
    {
        var trimmed = raw.Trim();
        if (!DatePattern.IsMatch(trimmed) ||
            !DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            throw new Refusal("bad_input", "日期格式应为 YYYY-MM-DD。");
        return trimmed;
    }

    private static string NormalizeNewlines(string text) =>
        text.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');

    private static string SanitizeInline(string text, int maxChars)
    {
        var clean = Regex.Replace(text.Replace('\r', ' ').Replace('\n', ' '), @"[\x00-\x1F\x7F]", "").Trim();
        return clean.Length <= maxChars ? clean : clean[..maxChars];
    }

    private static bool HasControlChars(string s)
    {
        foreach (var c in s)
            if (char.IsControl(c)) return true;
        return false;
    }

    private static string NowIso() => DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);

    private static JsonElement Wire<T>(T value) =>
        JsonSerializer.SerializeToElement(value, WireJson);

    private static int Utf8WireBytes<T>(T value) =>
        JsonSerializer.SerializeToUtf8Bytes(value, WireJson).Length;

    private static string RequiredText(JsonElement input, string name)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty(name, out var el) || el.ValueKind != JsonValueKind.String)
            throw new Refusal("bad_input", $"缺少字段 {name}。");
        return el.GetString() ?? "";
    }

    private static string? OptionalText(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? el.GetString() : null;

    private static long RequiredLong(JsonElement input, string name)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty(name, out var el) ||
            el.ValueKind != JsonValueKind.Number || !el.TryGetInt64(out var v))
            throw new Refusal("bad_input", $"缺少整数参数 {name}。");
        return v;
    }

    private static long? OptionalLong(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var v) ? v : null;

    private static int OptionalInt(JsonElement input, string name, int fallback) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) ? v : fallback;

    private static int? OptionalNullableInt(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) ? v : null;

    private static bool OptionalBool(JsonElement input, string name, bool fallback) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind is JsonValueKind.True or JsonValueKind.False ? el.GetBoolean() : fallback;

    private static bool? OptionalNullableBool(JsonElement input, string name) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(name, out var el) &&
        el.ValueKind is JsonValueKind.True or JsonValueKind.False ? el.GetBoolean() : null;

    private void PruneStaleUploads()
    {
        var cutoff = DateTimeOffset.UtcNow - UploadTtl;
        foreach (var k in uploads.Where(x => x.Value.Created < cutoff).Select(x => x.Key).ToArray())
            uploads.Remove(k);
    }

    private IndexDoc LoadIndexForRead() => File.Exists(indexPath) ? ReadJson<IndexDoc>(indexPath) : new IndexDoc();
    private IndexDoc LoadIndex() => LoadIndexForRead();

    private RemindersFileDoc LoadRemindersForRead() =>
        File.Exists(remindersPath) ? ReadJson<RemindersFileDoc>(remindersPath) : new RemindersFileDoc();
    private RemindersFileDoc LoadReminders() => LoadRemindersForRead();

    private string MonthPath(string monthKey) => Path.Combine(daysDir, monthKey + ".json");

    private MonthDoc LoadMonthForRead(string monthKey)
    {
        if (!MonthPattern.IsMatch(monthKey)) return new MonthDoc { Month = monthKey };
        var path = MonthPath(monthKey);
        return File.Exists(path) ? ReadJson<MonthDoc>(path) : new MonthDoc { Month = monthKey };
    }

    private MonthDoc LoadMonth(string monthKey) => LoadMonthForRead(monthKey);

    private static T ReadJson<T>(string path) where T : new()
    {
        var bytes = File.ReadAllBytes(path);
        return JsonSerializer.Deserialize<T>(bytes, StrictReadJson) ?? new T();
    }

    private void WriteIndexAtomic(IndexDoc index) => WriteJsonAtomic(indexPath, index);
    private void WriteRemindersAtomic(RemindersFileDoc rem) => WriteJsonAtomic(remindersPath, rem);

    private void WriteMonthAtomic(MonthDoc month)
    {
        Directory.CreateDirectory(daysDir);
        WriteJsonAtomic(MonthPath(month.Month), month);
    }

    private static void WriteJsonAtomic<T>(string path, T doc)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(doc, DiskJson);
        WriteBytesAtomic(path, bytes);
    }

    private static void WriteBytesAtomic(string path, byte[] bytes)
    {
        var dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var temp = path + ".tmp-" + Guid.NewGuid().ToString("N")[..12];
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temp, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temp))
            {
                try { File.Delete(temp); } catch { }
            }
        }
    }

    private static void CleanupTempFiles(string dir)
    {
        if (!Directory.Exists(dir)) return;
        foreach (var f in Directory.EnumerateFiles(dir, "*.tmp-*"))
        {
            try { File.Delete(f); } catch { }
        }
    }

    private void WriteReadableExportsAtomic(IndexDoc index, RemindersFileDoc remFile)
    {
        // Human-readable journal.txt for R-43 export
        var jSb = new StringBuilder();
        jSb.AppendLine("# Longe 日历日志导出");
        jSb.AppendLine();
        var months = index.Days.Keys.Select(d => d[..7]).Distinct(StringComparer.Ordinal).OrderBy(m => m, StringComparer.Ordinal);
        foreach (var m in months)
        {
            var monthDoc = LoadMonthForRead(m);
            foreach (var day in monthDoc.Days.Values.OrderBy(d => d.Date, StringComparer.Ordinal))
            {
                if (IsDayEmpty(day)) continue;
                jSb.Append("## ").Append(day.Date);
                if (!string.IsNullOrWhiteSpace(day.Title)) jSb.Append(" · ").Append(day.Title);
                if (NormalizeSensitivity(day.Sensitivity) == "secret") jSb.Append(" [仅本机]");
                jSb.AppendLine();
                if (!string.IsNullOrWhiteSpace(day.Mood) || day.Tags.Count > 0)
                {
                    if (!string.IsNullOrWhiteSpace(day.Mood)) jSb.Append("情绪: ").Append(day.Mood).Append("  ");
                    if (day.Tags.Count > 0) jSb.Append("标签: ").Append(string.Join(" ", day.Tags.Select(t => "#" + t)));
                    jSb.AppendLine();
                }
                foreach (var mom in day.Moments)
                    jSb.Append("- [").Append(mom.Time).Append("] ").AppendLine(mom.Text);
                if (!string.IsNullOrWhiteSpace(day.Body))
                {
                    jSb.AppendLine();
                    jSb.AppendLine(day.Body);
                }
                jSb.AppendLine();
            }
        }
        WriteBytesAtomic(readableJournalPath, Encoding.UTF8.GetBytes(jSb.ToString()));

        // Human-readable reminders.txt
        var rSb = new StringBuilder();
        rSb.AppendLine("# Longe 日历提醒导出");
        rSb.AppendLine();
        foreach (var r in remFile.Items.OrderBy(x => x.Date, StringComparer.Ordinal).ThenBy(x => x.Time, StringComparer.Ordinal))
        {
            var mark = r.Status switch { "done" => "[x]", "pending" => "[?待收]", _ => "[ ]" };
            rSb.Append(mark).Append(' ').Append(r.Date);
            if (!string.IsNullOrEmpty(r.Time)) rSb.Append(' ').Append(r.Time);
            rSb.Append("  ").Append(r.Title);
            if (r.Recurrence != "none") rSb.Append(" (").Append(r.Recurrence).Append(')');
            rSb.Append("  [").Append(r.SourceLabel).AppendLine("]");
            if (!string.IsNullOrWhiteSpace(r.Notes)) rSb.Append("    ").AppendLine(r.Notes.Replace("\n", "\n    "));
        }
        WriteBytesAtomic(readableRemindersPath, Encoding.UTF8.GetBytes(rSb.ToString()));

        // Standard RFC 5545 calendar.ics
        WriteBytesAtomic(icsPath, Encoding.UTF8.GetBytes(BuildIcsContent(remFile)));
    }

    private static string BuildIcsContent(RemindersFileDoc remFile)
    {
        var sb = new StringBuilder();
        sb.Append("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Longe//Calendar 1.0//ZH\r\nCALSCALE:GREGORIAN\r\n");
        var stamp = DateTimeOffset.UtcNow.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        foreach (var r in remFile.Items.Where(x => x.Status is "active" or "done"))
        {
            var dateDigits = r.Date.Replace("-", "", StringComparison.Ordinal);
            sb.Append("BEGIN:VEVENT\r\n");
            sb.Append("UID:").Append(r.Id).Append("@calendar.longe.ai\r\n");
            sb.Append("DTSTAMP:").Append(stamp).Append("\r\n");
            if (string.IsNullOrEmpty(r.Time))
            {
                sb.Append("DTSTART;VALUE=DATE:").Append(dateDigits).Append("\r\n");
            }
            else
            {
                var timeDigits = r.Time.Replace(":", "", StringComparison.Ordinal) + "00";
                sb.Append("DTSTART:").Append(dateDigits).Append('T').Append(timeDigits).Append("\r\n");
            }
            sb.Append("SUMMARY:").Append(EscapeIcs(r.Title)).Append("\r\n");
            if (!string.IsNullOrWhiteSpace(r.Notes))
                sb.Append("DESCRIPTION:").Append(EscapeIcs(r.Notes)).Append("\r\n");
            if (r.Status == "done")
                sb.Append("STATUS:COMPLETED\r\n");
            var rrule = r.Recurrence switch
            {
                "daily" => "FREQ=DAILY",
                "weekly" => "FREQ=WEEKLY",
                "monthly" => "FREQ=MONTHLY",
                "yearly" => "FREQ=YEARLY",
                _ => null
            };
            if (rrule != null) sb.Append("RRULE:").Append(rrule).Append("\r\n");
            sb.Append("END:VEVENT\r\n");
        }
        sb.Append("END:VCALENDAR\r\n");
        return sb.ToString();
    }

    private static string EscapeIcs(string text) => text
        .Replace("\\", "\\\\", StringComparison.Ordinal)
        .Replace(";", "\\;", StringComparison.Ordinal)
        .Replace(",", "\\,", StringComparison.Ordinal)
        .Replace("\n", "\\n", StringComparison.Ordinal);

    private static string SliceUtf16ForWire(string text, int start, int maxUtf8Bytes, out int? next)
    {
        if (start >= text.Length) { next = null; return ""; }
        var bytes = 0;
        var i = start;
        while (i < text.Length)
        {
            var isPair = char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]);
            var step = isPair ? 2 : 1;
            var runeBytes = Encoding.UTF8.GetByteCount(text.AsSpan(i, step));
            if (bytes + runeBytes > maxUtf8Bytes && i > start) break;
            bytes += runeBytes;
            i += step;
        }
        next = i < text.Length ? i : null;
        return text[start..i];
    }

    private static string ClipRunes(string text, int maxRunes)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var count = 0;
        var sb = new StringBuilder();
        foreach (var r in text.EnumerateRunes())
        {
            if (count >= maxRunes) { sb.Append('…'); break; }
            sb.Append(r.ToString());
            count++;
        }
        return sb.ToString();
    }

    private static string ClipUtf8(string text, int maxBytes)
    {
        if (Encoding.UTF8.GetByteCount(text) <= maxBytes) return text;
        var sb = new StringBuilder();
        var used = 0;
        foreach (var r in text.EnumerateRunes())
        {
            var s = r.ToString();
            var b = Encoding.UTF8.GetByteCount(s);
            if (used + b > maxBytes) break;
            sb.Append(s);
            used += b;
        }
        return sb.ToString();
    }

    private static string ExtractSnippet(string text, string query, int maxRunes)
    {
        var idx = text.IndexOf(query, StringComparison.OrdinalIgnoreCase);
        if (idx < 0) return ClipRunes(text, maxRunes);
        var start = Math.Max(0, idx - 60);
        if (start > 0 && char.IsLowSurrogate(text[start])) start++;
        var len = Math.Min(text.Length - start, 220);
        if (start + len < text.Length && char.IsHighSurrogate(text[start + len - 1])) len--;
        var raw = text.Substring(start, Math.Max(0, len)).Replace('\n', ' ');
        return (start > 0 ? "…" : "") + ClipRunes(raw, maxRunes);
    }
}

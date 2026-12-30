using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Longe.Core;

// M15-12 / M15-13 (#340), Host R-95..R-97, Shiye R-23..R-24, Workbench R-66.
// Generic Host-trusted external publish orchestration:
// - Not hardcoded to Dengxia in policy: reads manifest `network` (`requiresConfirmation` + `confirmNotice`)
//   and `accounts` declarations, while supporting the Dengxia OpenWorks.cs two-step publish protocol.
// - Never caches remote groups and never infers whether a group publishes straight to live or enters review.
// - Reuses R-94 private-directory regular-file staging (validates path/no-symlink/single-hardlink/SHA-256,
//   enforces <= 1 MiB with zero splitting -> PUBLISH_TOO_LARGE, deletes temp file immediately).
// - Re-verifies live manuscript digest right before consuming a confirmation ticket (edit-while-open ->
//   invalidate ticket + PUBLISH_DRAFT_CHANGED + zero outbound requests).
// - Atomically consumes confirmation ticket (at most one submit / one publish per confirmation).
// - On network drop / transport failure during submit or publish: persists `unknownOutcome` in
//   `external-publish-ledger.json` + Shiye receipt, NEVER auto-retries, blocks further writes until
//   read-only remote reconciliation (`GET /open/v1/works/{work}` or `GET /open/v1/works`) succeeds.
// - Saves publish receipt ONLY in Shiye's local store (NEVER in Workbench conversation trajectory).

public sealed record PublishGroupOption(long Id, string Name);

public sealed record PublishReceiptGroup(long Id, string Name);

public sealed record PublishReceiptView(
    string? WorkId,
    int? Version,
    string RemoteVersionDigest,
    string ManuscriptDigest,
    bool NotCurrent,
    string State,
    string? UnknownStage,
    string? Reason,
    PublishReceiptGroup[] Groups,
    string Url,
    string DestinationOrigin,
    string PublishedAt,
    string UpdatedAt);

public sealed record PublishPreflightInput(
    string ManuscriptId,
    string? Action = null,
    string? DestinationId = null,
    string? AccountSlotId = null);

public sealed record PublishPreflightView(
    bool Ready,
    bool NeedsLogin,
    bool NeedsAccountConsent,
    string? BlockingCode,
    string? BlockingMessage,
    bool UnknownOutcome,
    string? UnknownStage,
    string? TicketId,
    string Action,
    string ManuscriptId,
    string Title,
    string Byline,
    string Summary,
    string CoverColor,
    string Palette,
    int VolumeCount,
    int TotalChars,
    int PayloadBytes,
    int TotalParagraphs,
    int HumanParagraphs,
    int ModelParagraphs,
    int ModelEditedParagraphs,
    double ModelRatio,
    string ManuscriptDigest,
    string? FormatVersion,
    string? TypesetCheckedAt,
    string DestinationId,
    string DestinationOrigin,
    string AccountSlotId,
    string Issuer,
    string? AccountDisplayName,
    string? AccountSubject,
    string? ExistingWorkId,
    int? ExistingVersion,
    string? ExistingState,
    string? ExistingUrl,
    long[] ExistingGroupIds,
    PublishGroupOption[] Groups,
    string[] Notice,
    string NoticeHash);

public sealed record PublishExecuteInput(
    string TicketId,
    long[] Groups,
    bool NoticeChecked);

public sealed record PublishUnknownDetail(
    string Stage,
    string ManuscriptId,
    string? WorkId,
    int? Version);

public sealed record PublishExecuteResult(
    bool Ok,
    string Outcome,
    string? UnknownStage,
    string? WorkId,
    int? Version,
    string State,
    string? Url,
    string? Reason,
    string Message,
    PublishReceiptView? Receipt);

public sealed record PublishReconcileInput(
    string ManuscriptId,
    string? DestinationId = null,
    string? AccountSlotId = null);

public sealed record PublishReconcileResult(
    bool Found,
    bool WasUnknown,
    string? RemoteState,
    string NextAction,
    string Message,
    PublishReceiptView? Receipt);

public sealed record PublishCancelInput(string TicketId);

public sealed record PublishGroupsPrepareInput(
    string ManuscriptId,
    string? DestinationId = null,
    string? AccountSlotId = null);

public sealed record PublishGroupsPrepareView(
    string TicketId,
    string ManuscriptId,
    string Title,
    string WorkId,
    string Url,
    string State,
    string DestinationOrigin,
    string? AccountDisplayName,
    long[] CurrentGroupIds,
    PublishGroupOption[] Groups,
    string[] Notice);

public sealed record PublishGroupsExecuteInput(
    string TicketId,
    long[] Groups);

public sealed record PublishWithdrawPrepareInput(
    string ManuscriptId,
    string? DestinationId = null,
    string? AccountSlotId = null);

public sealed record PublishWithdrawPrepareView(
    string TicketId,
    string ManuscriptId,
    string Title,
    string WorkId,
    int Version,
    string Url,
    string State,
    string DestinationOrigin,
    string? AccountDisplayName,
    string Warning,
    bool IsRecall);

public sealed record PublishWithdrawExecuteInput(
    string TicketId,
    bool Confirmed);

public sealed record PublishActionResult(
    bool Ok,
    string WorkId,
    int Version,
    string State,
    string Url,
    string Message,
    PublishReceiptView Receipt);

// Persistent ledger for unknown-outcome records across network drops and Host restarts (R-97).
public sealed record PersistedUnknownPublish(
    string AppKey,
    string ManuscriptId,
    string DestinationId,
    string DestinationOrigin,
    string AccountSlotId,
    string Issuer,
    string ClientId,
    string AccountSubject,
    string Action,
    string Stage,
    string ManuscriptDigest,
    string ClientKey,
    string? WorkId,
    int? Version,
    string? RemoteVersionDigest,
    string Title,
    string Byline,
    long[] Groups,
    string[] GroupNames,
    string OccurredAt);

public sealed record ExternalPublishLedger(
    int Schema,
    long Revision,
    PersistedUnknownPublish[] UnknownOutcomes)
{
    internal static readonly ExternalPublishLedger Empty = new(1, 0, []);
}

// Internal worker & Dengxia OpenWorks.cs wire DTOs (AOT source-generated via CoreJsonContext).
internal sealed record StagedPublishParagraph(string Id, string Text, string Provenance);

internal sealed record StagedPublishVolume(
    string Id,
    string Title,
    string Digest,
    string Markdown,
    StagedPublishParagraph[] Paragraphs);

internal sealed record StagedPublishTypesetInfo(
    bool Ok = false,
    string ManuscriptDigest = "",
    string FormatVersion = "",
    string CheckedAt = "",
    int IssueCount = 0);

internal sealed record StagedPublishReceiptWire(
    string? WorkId = null,
    int? Version = null,
    string RemoteVersionDigest = "",
    string ManuscriptDigest = "",
    string State = "",
    string? UnknownStage = null,
    string? Reason = null,
    PublishReceiptGroup[]? Groups = null,
    string Url = "",
    string DestinationOrigin = "",
    string PublishedAt = "",
    string UpdatedAt = "");

internal sealed record StagedPublishPayload(
    string ManuscriptId = "",
    string ManuscriptDigest = "",
    string Title = "",
    string Author = "",
    string Summary = "",
    string CoverColor = "",
    StagedPublishTypesetInfo? LastTypeset = null,
    StagedPublishReceiptWire? PublishReceipt = null,
    StagedPublishVolume[]? Volumes = null);

internal sealed record StageManuscriptPublishInput(string ManuscriptId);

internal sealed record ManuscriptPublishDigestInput(string ManuscriptId);

internal sealed record SavePublishReceiptPayload(
    string ManuscriptId,
    bool Clear,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] StagedPublishReceiptWire? Receipt,
    bool UpdateLastPublished);

internal sealed record PublishParagraphProvWire(string Volume, string Id, string Provenance);

internal sealed record PublishModelDeclaration(
    bool Used,
    string[] Volumes,
    [property: JsonPropertyName("human_edited")] bool HumanEdited,
    int TotalParagraphs,
    int HumanParagraphs,
    int ModelParagraphs,
    int ModelEditedParagraphs,
    double ModelRatio,
    PublishParagraphProvWire[] Paragraphs);

internal sealed record DengxiaWorkVolumeManifest(string Volume, string Title, string Digest);

internal sealed record DengxiaCreateWorkRequest(
    string ClientKey,
    string Title,
    string Byline,
    string About,
    string Subject,
    string Palette,
    string Original,
    bool NotesInline,
    PublishModelDeclaration Model,
    string[] References,
    DengxiaWorkVolumeManifest[] Volumes);

internal sealed record DengxiaCreateVersionRequest(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Base,
    string Title,
    string Byline,
    string About,
    string Subject,
    string Palette,
    string Original,
    bool NotesInline,
    PublishModelDeclaration Model,
    string[] References,
    DengxiaWorkVolumeManifest[] Volumes);

internal sealed record DengxiaUploadVolumeRequest(string Body);

internal sealed record DengxiaPublishVersionRequest(
    long[] Groups,
    string Digest,
    bool ConfirmOriginal,
    bool ConfirmNoAdvice);

internal sealed record DengxiaChangeGroupsRequest(long[] Groups);

public sealed partial class ApplicationCenter
{
    public const string PublishWorksBasePath = "/open/v1/works";
    public const string PublishGroupsPath = "/open/v1/works/groups";
    private const string ExternalPublishLedgerFile = "external-publish-ledger.json";
    private const string WithdrawWarningText = "已经被读到的收不回。";

    private sealed record PreparedVolumeBody(string Slug, string Title, string NormalizedMarkdown, string Sha256Digest);

    private sealed class PendingPublishTicket
    {
        internal required string TicketId { get; init; }
        internal required string AppKey { get; init; }
        internal required string AppIdentity { get; init; }
        internal required long Generation { get; init; }
        internal required string ManuscriptId { get; init; }
        internal required string DestinationId { get; init; }
        internal required string DestinationOrigin { get; init; }
        internal required string AccountSlotId { get; init; }
        internal required string Issuer { get; init; }
        internal required string ClientId { get; init; }
        internal required string AccountSubject { get; init; }
        internal required ExternalPublishAction Action { get; init; }
        internal required string ManuscriptDigest { get; init; }
        internal required string NoticeHash { get; init; }
        internal required string[] Notice { get; init; }
        internal required PublishGroupOption[] AvailableGroups { get; init; }
        internal required string Title { get; init; }
        internal required string SafeTitle { get; init; }
        internal required string Byline { get; init; }
        internal required string Summary { get; init; }
        internal required string Palette { get; init; }
        internal string? ExistingWorkId { get; init; }
        internal int? ExistingVersion { get; init; }
        internal string? ExistingRemoteVersionDigest { get; init; }
        internal string? ExistingState { get; init; }
        internal string? ExistingUrl { get; init; }
        internal bool IsRecall { get; init; }
        internal PreparedVolumeBody[] Volumes { get; init; } = [];
        internal PublishModelDeclaration? ModelDecl { get; init; }
        internal ExternalPublishMachineState Machine { get; set; } = new(null, 0);
        internal ExternalPublishBinding PolicyBinding { get; set; } = new(0, 0, 0, 0, ExternalPublishAction.SubmitAndPublish, 0, [], 0);
        internal long PolicyDigestId { get; init; }
        internal long PolicyNoticeHashId { get; init; }
        internal long PolicyAppId { get; init; }
        internal long PolicyManuscriptId { get; init; }
        internal long PolicyDestId { get; init; }
        internal long PolicyAccountId { get; init; }
        internal long NumericTicketId { get; init; }
    }

    private readonly Lock publishGate = new();
    private bool publishLedgerReadable = true;
    private ExternalPublishLedger publishLedger = ExternalPublishLedger.Empty;
    private readonly Dictionary<string, PendingPublishTicket> pendingPublishTickets = new(StringComparer.Ordinal);
    private long nextNumericPublishTicketId = 1;

    /// <summary>Internal test-only seam to simulate a misbehaving worker returning an outside path,
    /// traversal, symlink, hardlink, oversized file, or tampered digest during <c>stageManuscriptPublish</c>.</summary>
    internal Func<string, string, StagedTypesetFilePointer?>? PublishStageOverride { get; init; }

    private void LoadExternalPublishLedger()
    {
        var path = Path.Combine(home, ExternalPublishLedgerFile);
        if (!File.Exists(path))
        {
            lock (publishGate)
            {
                publishLedgerReadable = true;
                publishLedger = ExternalPublishLedger.Empty;
            }
            return;
        }
        try
        {
            var loaded = DevelopmentProfile.Load<ExternalPublishLedger>(home, ExternalPublishLedgerFile, 512 * 1024);
            lock (publishGate)
            {
                publishLedgerReadable = loaded.Schema == 1;
                publishLedger = loaded.Schema == 1 ? loaded : ExternalPublishLedger.Empty;
            }
        }
        catch (Exception ex) when (BadFile(ex) || ex is HostError)
        {
            lock (publishGate)
            {
                publishLedgerReadable = false;
                publishLedger = ExternalPublishLedger.Empty;
            }
        }
    }

    private void SavePublishLedgerLocked(ExternalPublishLedger next)
    {
        var bumped = next with { Revision = next.Revision + 1 };
        var bytes = JsonSerializer.SerializeToUtf8Bytes(bumped, CoreJsonContext.Strict.ExternalPublishLedger);
        Action write = () => DevelopmentProfile.Write(home, ExternalPublishLedgerFile, bytes);
        if (storage != null) storage.Save(() => { write(); return true; });
        else write();
        publishLedger = bumped;
    }

    internal void InvalidatePendingPublishTicketsByApp(string appKey)
    {
        lock (publishGate)
        {
            var keys = pendingPublishTickets.Where(kv => string.Equals(kv.Value.AppKey, appKey, StringComparison.Ordinal))
                .Select(kv => kv.Key).ToArray();
            foreach (var k in keys) pendingPublishTickets.Remove(k);
        }
    }

    internal void InvalidatePendingPublishTicketsByAccount(string issuer, string clientId)
    {
        lock (publishGate)
        {
            var keys = pendingPublishTickets.Where(kv =>
                string.Equals(kv.Value.Issuer, issuer, StringComparison.Ordinal) &&
                string.Equals(kv.Value.ClientId, clientId, StringComparison.Ordinal))
                .Select(kv => kv.Key).ToArray();
            foreach (var k in keys) pendingPublishTickets.Remove(k);
        }
    }

    private static long StablePositiveId(string text)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(text));
        var val = BitConverter.ToInt64(hash, 0) & long.MaxValue;
        return val == 0 ? 1 : val;
    }

    private static string DeterministicClientKey(string manuscriptId, string manuscriptDigest)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"longe-publish-v1:{manuscriptId}:{manuscriptDigest}"));
        Span<byte> guidBytes = stackalloc byte[16];
        hash.AsSpan(0, 16).CopyTo(guidBytes);
        return new Guid(guidBytes).ToString("D");
    }

    private static string MapShiyeCoverToDengxiaPalette(string? coverColor) => coverColor switch
    {
        "suxuan" => "xuan",
        "ganqing" => "dai",
        "mosong" => "song",
        "zheshi" => "zhe",
        "zhusha" => "zhu",
        _ => "mo"
    };

    private static string SafeDengxiaBookTitle(string? title) =>
        string.Concat((string.IsNullOrWhiteSpace(title) ? "未命名书稿" : title.Trim())
            .Select(c => char.IsWhiteSpace(c) ? '·' : c));

    private static string HashNotice(string[] notice) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("\n", notice))));

    private PersistedUnknownPublish? FindUnknownPublishLocked(string appKey, string manuscriptId) =>
        publishLedgerReadable
            ? publishLedger.UnknownOutcomes.FirstOrDefault(u =>
                string.Equals(u.AppKey, appKey, StringComparison.Ordinal) &&
                string.Equals(u.ManuscriptId, manuscriptId, StringComparison.Ordinal))
            : null;

    private void RecordUnknownPublishLocked(PersistedUnknownPublish entry)
    {
        if (!publishLedgerReadable) return;
        var rest = publishLedger.UnknownOutcomes
            .Where(u => !(string.Equals(u.AppKey, entry.AppKey, StringComparison.Ordinal) &&
                          string.Equals(u.ManuscriptId, entry.ManuscriptId, StringComparison.Ordinal)))
            .ToArray();
        SavePublishLedgerLocked(publishLedger with { UnknownOutcomes = [.. rest, entry] });
    }

    private void ClearUnknownPublishLocked(string appKey, string manuscriptId)
    {
        if (!publishLedgerReadable) return;
        var rest = publishLedger.UnknownOutcomes
            .Where(u => !(string.Equals(u.AppKey, appKey, StringComparison.Ordinal) &&
                          string.Equals(u.ManuscriptId, manuscriptId, StringComparison.Ordinal)))
            .ToArray();
        if (rest.Length != publishLedger.UnknownOutcomes.Length)
            SavePublishLedgerLocked(publishLedger with { UnknownOutcomes = rest });
    }

    private static void RequireManifestSupportsPublishPath(
        NetworkDestination dest,
        string path,
        string method,
        bool requireConfirmFlag)
    {
        if (!dest.Paths.Any(p => AppNetworkPolicy.PathCovers(p, path)))
            throw new HostError("NETWORK_PATH_REFUSED", 403);
        if (!dest.Methods.Contains(method, StringComparer.Ordinal))
            throw new HostError("NETWORK_METHOD_REFUSED", 403);
        if (requireConfirmFlag && !AppNetworkPolicy.DestRequiresConfirmation(dest, path, method))
            throw new HostError("NETWORK_CONFIRMATION_REQUIRED", 403);
    }

    private async Task<AppNetworkSendResult> SendPublishHttpAsync(
        ResolvedShiyeTypesetTarget target,
        AccountTriple authTriple,
        PersistedAccountConsent authConsent,
        string path,
        string method,
        byte[]? bodyBytes,
        bool requireConfirmRule,
        CancellationToken cancellationToken)
    {
        RequireManifestSupportsPublishPath(target.Destination, path, method, requireConfirmRule);
        RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, path, method);

        if (bodyBytes is { Length: > 0 } && bodyBytes.Length > NetworkCaps.MaxRequestBytes)
            throw new HostError("PUBLISH_TOO_LARGE", 413);

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, target.Lease.Stopping);
        var flight = new NetworkFlight(target.Generation, target.Destination.Origin, linkedCts);
        ReserveTypesetRateSlots(target.AppKey, target.AppIdentity.Split('@')[0], target.AppName,
            target.Destination, 1, flight);

        try
        {
            var client = new AppNetworkClient(NetworkEgressPolicy, NetworkEgressNetwork, ResolveDevTransportOrigin);
            var exchange = TokenExchange();
            var acquired = await exchange.AcquireAccessTokenAsync(
                authTriple, target.AppIdentity, authConsent.SlotId, authConsent.Audience, authConsent.Scopes,
                forceRefresh: false, linkedCts.Token).ConfigureAwait(false);
            if (acquired.AccessToken == null)
            {
                if (acquired.SignedOutTriple) HandleTripleSignedOutFromInvalidGrant(authTriple);
                var code = acquired.ErrorCode ?? "ACCOUNT_SIGNIN_REQUIRED";
                throw new HostError(code, StatusForNetworkError(code));
            }

            var currentToken = acquired.AccessToken;
            var contentType = bodyBytes != null ? "application/json" : null;
            var sent = await client.SendAsync(
                target.Destination, path, "", method, bodyBytes, contentType,
                NetworkCaps, NetworkTimeout, linkedCts.Token,
                authorizationBearer: currentToken,
                echoGuard: (body, rawHeaders) => exchange.ContainsMasterOrAccessEcho(authTriple, currentToken, body, rawHeaders),
                intercept401ForRefresh: true).ConfigureAwait(false);

            if (sent.Response.Status == 401)
            {
                var refreshed = await exchange.AcquireAccessTokenAsync(
                    authTriple, target.AppIdentity, authConsent.SlotId, authConsent.Audience, authConsent.Scopes,
                    forceRefresh: true, linkedCts.Token, failedAccessToken: currentToken).ConfigureAwait(false);
                if (refreshed.AccessToken == null)
                {
                    if (refreshed.SignedOutTriple) HandleTripleSignedOutFromInvalidGrant(authTriple);
                    var code = refreshed.ErrorCode ?? "ACCOUNT_SIGNIN_REQUIRED";
                    throw new HostError(code, StatusForNetworkError(code));
                }
                currentToken = refreshed.AccessToken;
                sent = await client.SendAsync(
                    target.Destination, path, "", method, bodyBytes, contentType,
                    NetworkCaps, NetworkTimeout, linkedCts.Token,
                    authorizationBearer: currentToken,
                    echoGuard: (body, rawHeaders) => exchange.ContainsMasterOrAccessEcho(authTriple, currentToken, body, rawHeaders))
                    .ConfigureAwait(false);
            }

            if (IsUnavailable || linkedCts.IsCancellationRequested ||
                !StillLiveForDelivery(target.AppKey, target.Slot, target.Generation, target.Destination.Origin))
            {
                throw new HostError("NETWORK_CANCELLED", 409);
            }

            RecordNetworkDiagnostic(target.AppKey, target.AppIdentity.Split('@')[0], target.AppName,
                target.Destination.Id, target.Destination.Origin, path, method,
                "OK", sent.Route, $"publish_status_{sent.Response.Status}");
            return sent;
        }
        finally
        {
            lock (networkGate)
            {
                if (networkFlights.TryGetValue(target.AppKey, out var list))
                {
                    list.Remove(flight);
                    if (list.Count == 0) networkFlights.Remove(target.AppKey);
                }
            }
        }
    }

    private async Task<PublishGroupOption[]> FetchLivePublishGroupsAsync(
        ResolvedShiyeTypesetTarget target,
        AccountTriple authTriple,
        PersistedAccountConsent authConsent,
        CancellationToken cancellationToken)
    {
        AppNetworkSendResult sent;
        try
        {
            sent = await SendPublishHttpAsync(
                target, authTriple, authConsent, PublishGroupsPath, "GET", null,
                requireConfirmRule: false, cancellationToken).ConfigureAwait(false);
        }
        catch (AppNetworkTransportException err)
        {
            throw new HostError(err.Code, StatusForNetworkError(err.Code));
        }

        if (sent.Response.Status == 401) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (sent.Response.Status == 403) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);
        if (sent.Response.Status == 429) throw new HostError("NETWORK_RATE_LIMITED", 429);
        if (sent.Response.Status < 200 || sent.Response.Status >= 300)
            throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);

        try
        {
            using var doc = JsonDocument.Parse(sent.Response.Body);
            if (!doc.RootElement.TryGetProperty("groups", out var arr) || arr.ValueKind != JsonValueKind.Array)
                throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);
            var list = new List<PublishGroupOption>();
            foreach (var item in arr.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                if (!item.TryGetProperty("id", out var idEl) || idEl.ValueKind != JsonValueKind.Number || !idEl.TryGetInt64(out var gid))
                    continue;
                var name = item.TryGetProperty("name", out var nEl) && nEl.ValueKind == JsonValueKind.String
                    ? nEl.GetString() ?? ""
                    : "";
                if (string.IsNullOrWhiteSpace(name)) continue;
                list.Add(new PublishGroupOption(gid, name));
            }
            return list.ToArray();
        }
        catch (JsonException)
        {
            throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);
        }
    }

    private async Task<PublishReceiptView?> SavePublishReceiptToWorkerAsync(
        string appKey,
        long generation,
        string manuscriptId,
        StagedPublishReceiptWire? receipt,
        bool clear,
        bool updateLastPublished,
        CancellationToken cancellationToken)
    {
        var payload = JsonSerializer.SerializeToElement(
            new SavePublishReceiptPayload(manuscriptId, clear, clear ? null : receipt, updateLastPublished),
            CoreJsonContext.Strict.SavePublishReceiptPayload);
        var reply = await CallHostWorkerAsync(appKey, generation, "savePublishReceipt", payload, cancellationToken)
            .ConfigureAwait(false);
        if (reply.TryGetProperty("refused", out var refEl) && refEl.ValueKind == JsonValueKind.String)
            throw new HostError("PROVIDER_FAILED", 502);
        if (!reply.TryGetProperty("publishReceipt", out var prEl) || prEl.ValueKind != JsonValueKind.Object)
            return null;
        return ParsePublishReceiptView(prEl);
    }

    private static PublishReceiptView ParsePublishReceiptView(JsonElement prEl)
    {
        var workId = prEl.TryGetProperty("workId", out var wEl) && wEl.ValueKind == JsonValueKind.String ? wEl.GetString() : null;
        int? version = prEl.TryGetProperty("version", out var vEl) && vEl.ValueKind == JsonValueKind.Number && vEl.TryGetInt32(out var vi) ? vi : null;
        var remoteDigest = prEl.TryGetProperty("remoteVersionDigest", out var rdEl) && rdEl.ValueKind == JsonValueKind.String ? rdEl.GetString() ?? "" : "";
        var msDigest = prEl.TryGetProperty("manuscriptDigest", out var mdEl) && mdEl.ValueKind == JsonValueKind.String ? mdEl.GetString() ?? "" : "";
        var notCurrent = prEl.TryGetProperty("notCurrent", out var ncEl) && ncEl.ValueKind == JsonValueKind.True;
        var state = prEl.TryGetProperty("state", out var stEl) && stEl.ValueKind == JsonValueKind.String ? stEl.GetString() ?? "" : "";
        var unknownStage = prEl.TryGetProperty("unknownStage", out var usEl) && usEl.ValueKind == JsonValueKind.String ? usEl.GetString() : null;
        var reason = prEl.TryGetProperty("reason", out var rEl) && rEl.ValueKind == JsonValueKind.String ? rEl.GetString() : null;
        var url = prEl.TryGetProperty("url", out var uEl) && uEl.ValueKind == JsonValueKind.String ? uEl.GetString() ?? "" : "";
        var origin = prEl.TryGetProperty("destinationOrigin", out var oEl) && oEl.ValueKind == JsonValueKind.String ? oEl.GetString() ?? "" : "";
        var pubAt = prEl.TryGetProperty("publishedAt", out var pEl) && pEl.ValueKind == JsonValueKind.String ? pEl.GetString() ?? "" : "";
        var updAt = prEl.TryGetProperty("updatedAt", out var upEl) && upEl.ValueKind == JsonValueKind.String ? upEl.GetString() ?? "" : "";
        var groups = new List<PublishReceiptGroup>();
        if (prEl.TryGetProperty("groups", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var g in gArr.EnumerateArray())
            {
                if (g.ValueKind != JsonValueKind.Object) continue;
                if (g.TryGetProperty("id", out var gi) && gi.ValueKind == JsonValueKind.Number && gi.TryGetInt64(out var gid))
                {
                    var gname = g.TryGetProperty("name", out var gn) && gn.ValueKind == JsonValueKind.String ? gn.GetString() ?? "" : "";
                    groups.Add(new PublishReceiptGroup(gid, gname));
                }
            }
        }
        return new PublishReceiptView(workId, version, remoteDigest, msDigest, notCurrent, state, unknownStage, reason,
            groups.ToArray(), url, origin, pubAt, updAt);
    }

    /// <summary>Host R-96, R-97, Shiye R-23. Trusted UI only. Runs preflight (auth, unknown-outcome gate,
    /// file-based staging <= 1 MiB, typeset-passed check for current digest, live remote groups query,
    /// model provenance stats) and opens a one-time confirmation ticket.</summary>
    public async Task<PublishPreflightView> PreflightPublishAsync(
        PublishPreflightInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable) throw new HostError("READ_ONLY");
        if (input == null || !ValidManuscriptId(input.ManuscriptId))
            throw new HostError("BAD_INPUT", 400);

        var actionName = string.IsNullOrWhiteSpace(input.Action) ? "submit_and_publish" : input.Action.Trim();
        var action = actionName switch
        {
            "submit_and_publish" => ExternalPublishAction.SubmitAndPublish,
            "publish_only" => ExternalPublishAction.PublishOnly,
            _ => throw new HostError("BAD_INPUT", 400)
        };

        var target = TryResolveShiyeTypesetTarget(input.ManuscriptId, input.DestinationId, input.AccountSlotId, out _, out _);
        if (target == null)
            throw new HostError("NO_APP", 409);

        // Return clean login-redirect view before staging or touching network (Issue #340 A-69).
        if (!target.AccountSignedIn || !target.AccountSlotConsented)
        {
            return new PublishPreflightView(
                Ready: false,
                NeedsLogin: !target.AccountSignedIn,
                NeedsAccountConsent: target.AccountSignedIn && !target.AccountSlotConsented,
                BlockingCode: !target.AccountSignedIn ? "ACCOUNT_SIGNIN_REQUIRED" : "ACCOUNT_CONSENT_REQUIRED",
                BlockingMessage: !target.AccountSignedIn
                    ? "请先登录并连接灯下账户，再发布书稿。"
                    : "请先确认允许拾页使用当前账户连接灯下，再发布书稿。",
                UnknownOutcome: false,
                UnknownStage: null,
                TicketId: null,
                Action: actionName,
                ManuscriptId: input.ManuscriptId,
                Title: "",
                Byline: "",
                Summary: "",
                CoverColor: "qingliu",
                Palette: "mo",
                VolumeCount: 0,
                TotalChars: 0,
                PayloadBytes: 0,
                TotalParagraphs: 0,
                HumanParagraphs: 0,
                ModelParagraphs: 0,
                ModelEditedParagraphs: 0,
                ModelRatio: 0,
                ManuscriptDigest: "",
                FormatVersion: null,
                TypesetCheckedAt: null,
                DestinationId: target.Destination.Id,
                DestinationOrigin: target.Destination.Origin,
                AccountSlotId: target.AccountSlot.Id,
                Issuer: target.AccountSlot.Issuer,
                AccountDisplayName: target.AccountDisplayName,
                AccountSubject: target.AccountSubject,
                ExistingWorkId: null,
                ExistingVersion: null,
                ExistingState: null,
                ExistingUrl: null,
                ExistingGroupIds: [],
                Groups: [],
                Notice: target.Destination.ConfirmNotice ?? [],
                NoticeHash: HashNotice(target.Destination.ConfirmNotice ?? []));
        }

        // Check unresolved unknownOutcome BEFORE anything else (R-97).
        lock (publishGate)
        {
            if (!publishLedgerReadable) throw new HostError("READ_ONLY");
            if (FindUnknownPublishLocked(target.AppKey, input.ManuscriptId) is { } pendingUnknown)
            {
                return new PublishPreflightView(
                    Ready: false,
                    NeedsLogin: false,
                    NeedsAccountConsent: false,
                    BlockingCode: "PUBLISH_OUTCOME_UNKNOWN",
                    BlockingMessage: pendingUnknown.Stage == "publish"
                        ? "上次上架途中网络中断，结果不明。请先查询远端状态再决定下一步。"
                        : "上次提交途中网络中断，结果不明。请先查询远端状态再决定下一步。",
                    UnknownOutcome: true,
                    UnknownStage: pendingUnknown.Stage,
                    TicketId: null,
                    Action: actionName,
                    ManuscriptId: input.ManuscriptId,
                    Title: pendingUnknown.Title,
                    Byline: pendingUnknown.Byline,
                    Summary: "",
                    CoverColor: "qingliu",
                    Palette: "mo",
                    VolumeCount: 0,
                    TotalChars: 0,
                    PayloadBytes: 0,
                    TotalParagraphs: 0,
                    HumanParagraphs: 0,
                    ModelParagraphs: 0,
                    ModelEditedParagraphs: 0,
                    ModelRatio: 0,
                    ManuscriptDigest: pendingUnknown.ManuscriptDigest,
                    FormatVersion: null,
                    TypesetCheckedAt: null,
                    DestinationId: target.Destination.Id,
                    DestinationOrigin: target.Destination.Origin,
                    AccountSlotId: target.AccountSlot.Id,
                    Issuer: target.AccountSlot.Issuer,
                    AccountDisplayName: target.AccountDisplayName,
                    AccountSubject: target.AccountSubject,
                    ExistingWorkId: pendingUnknown.WorkId,
                    ExistingVersion: pendingUnknown.Version,
                    ExistingState: "unknown",
                    ExistingUrl: pendingUnknown.WorkId != null ? $"/w/{pendingUnknown.WorkId}" : null,
                    ExistingGroupIds: pendingUnknown.Groups,
                    Groups: [],
                    Notice: target.Destination.ConfirmNotice ?? [],
                    NoticeHash: HashNotice(target.Destination.ConfirmNotice ?? []));
            }
        }

        // Stage manuscript from offline worker private dir, inspect & validate regular file + SHA-256 + <= 1 MiB, delete temp file immediately!
        StagedTypesetFilePointer stagedPointer;
        var overridePtr = PublishStageOverride?.Invoke(target.Slot.Worker.Home, input.ManuscriptId);
        if (overridePtr != null)
        {
            stagedPointer = overridePtr;
        }
        else
        {
            var stageInput = JsonSerializer.SerializeToElement(
                new StageManuscriptPublishInput(input.ManuscriptId),
                CoreJsonContext.Strict.StageManuscriptPublishInput);
            var stageReply = await CallHostWorkerAsync(
                target.AppKey, target.Generation, "stageManuscriptPublish", stageInput, cancellationToken)
                .ConfigureAwait(false);
            if (stageReply.TryGetProperty("refused", out var refEl) && refEl.ValueKind == JsonValueKind.String)
            {
                var refCode = refEl.GetString() ?? "";
                throw refCode switch
                {
                    "too_large" => new HostError("PUBLISH_TOO_LARGE", 413),
                    "not_found" => new HostError("NOT_FOUND", 404),
                    _ => new HostError("PROVIDER_FAILED", 502)
                };
            }
            var stagedFile = stageReply.TryGetProperty("file", out var fEl) && fEl.ValueKind == JsonValueKind.String ? fEl.GetString() ?? "" : "";
            var stagedDigest = stageReply.TryGetProperty("digest", out var dEl) && dEl.ValueKind == JsonValueKind.String ? dEl.GetString() ?? "" : "";
            var stagedBytes = stageReply.TryGetProperty("bytes", out var bEl) && bEl.ValueKind == JsonValueKind.Number && bEl.TryGetInt32(out var bi) ? bi : 0;
            var msDigest = stageReply.TryGetProperty("manuscriptDigest", out var mEl) && mEl.ValueKind == JsonValueKind.String ? mEl.GetString() ?? "" : "";
            stagedPointer = new StagedTypesetFilePointer(stagedFile, stagedDigest, stagedBytes, msDigest);
        }

        var inspection = ManuscriptTypesetPolicy.InspectReadAndDeleteStagedFile(
            target.Slot.Worker.Home,
            stagedPointer.File,
            stagedPointer.Digest,
            NetworkCaps.MaxRequestBytes);
        if (inspection.Verdict == TypesetStagedFileVerdict.RejectSizeLimit)
            throw new HostError("PUBLISH_TOO_LARGE", 413);
        if (inspection.Verdict == TypesetStagedFileVerdict.RejectDigestMismatch)
            throw new HostError("TYPESET_DIGEST_MISMATCH", 403);
        if (inspection.Verdict != TypesetStagedFileVerdict.AdmitFile || inspection.Bytes == null)
            throw new HostError("TYPESET_FILE_INVALID", 403);

        StagedPublishPayload staged;
        try
        {
            staged = JsonSerializer.Deserialize(inspection.Bytes, CoreJsonContext.Strict.StagedPublishPayload)
                ?? throw new HostError("TYPESET_FILE_INVALID", 400);
        }
        catch (JsonException)
        {
            throw new HostError("TYPESET_FILE_INVALID", 400);
        }

        if (!string.Equals(staged.ManuscriptId, input.ManuscriptId, StringComparison.Ordinal))
            throw new HostError("TYPESET_FILE_INVALID", 400);

        if (staged.Volumes is not { Length: > 0 })
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "书稿还没有分卷，不能发布。");

        // R-96 / Shiye R-23: typeset MUST have passed for the EXACT current manuscript digest!
        if (staged.LastTypeset == null ||
            !staged.LastTypeset.Ok ||
            staged.LastTypeset.IssueCount > 0 ||
            !string.Equals(staged.LastTypeset.ManuscriptDigest, staged.ManuscriptDigest, StringComparison.Ordinal))
        {
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "书稿尚未通过当前稿的试排预检，请先试排并解决全部格式问题。");
        }

        // For publish_only, require an existing ready receipt matching the current manuscript digest.
        if (action == ExternalPublishAction.PublishOnly)
        {
            if (staged.PublishReceipt == null ||
                string.IsNullOrEmpty(staged.PublishReceipt.WorkId) ||
                staged.PublishReceipt.Version is not > 0 ||
                string.IsNullOrEmpty(staged.PublishReceipt.RemoteVersionDigest) ||
                staged.PublishReceipt.State != "ready" ||
                !string.Equals(staged.PublishReceipt.ManuscriptDigest, staged.ManuscriptDigest, StringComparison.Ordinal))
            {
                throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "当前没有待补办上架的已提交版本，请走完整发布确认。");
            }
        }

        // Compute volume markdowns, digests, char count, and M15-14 paragraph provenance stats from staged bytes.
        var safeTitle = SafeDengxiaBookTitle(staged.Title);
        var preparedVolumes = new List<PreparedVolumeBody>(staged.Volumes.Length);
        var modelVolSlugs = new List<string>();
        var allParaProv = new List<PublishParagraphProvWire>();
        int totalChars = 0, totalParas = 0, humanParas = 0, modelParas = 0, modelEditedParas = 0;

        for (var i = 0; i < staged.Volumes.Length; i++)
        {
            var vol = staged.Volumes[i];
            var slug = (i + 1).ToString("D2", CultureInfo.InvariantCulture);
            var (md, _) = BuildDengxiaVolumeMarkdown(safeTitle, vol.Title, vol.Markdown);
            var normalizedMd = md.Replace("\r\n", "\n").Replace('\r', '\n');
            var mdBytes = Encoding.UTF8.GetBytes(normalizedMd);
            if (mdBytes.Length > NetworkCaps.MaxRequestBytes)
                throw new HostError("PUBLISH_TOO_LARGE", 413);
            var mdDigest = Convert.ToHexStringLower(SHA256.HashData(mdBytes));
            preparedVolumes.Add(new PreparedVolumeBody(slug, vol.Title, normalizedMd, mdDigest));
            totalChars += CountUnicodeScalarValues(vol.Markdown ?? "");

            var volHasModel = false;
            foreach (var p in vol.Paragraphs ?? [])
            {
                totalParas++;
                switch (p.Provenance)
                {
                    case "model":
                        modelParas++;
                        volHasModel = true;
                        break;
                    case "model_edited":
                        modelEditedParas++;
                        volHasModel = true;
                        break;
                    default:
                        humanParas++;
                        break;
                }
                allParaProv.Add(new PublishParagraphProvWire(slug, p.Id, p.Provenance));
            }
            if (volHasModel) modelVolSlugs.Add(slug);
        }

        var modelInvolved = modelParas + modelEditedParas;
        var modelRatio = totalParas > 0 ? Math.Round((double)modelInvolved / totalParas, 4) : 0.0;
        var modelDecl = new PublishModelDeclaration(
            Used: modelInvolved > 0,
            Volumes: modelVolSlugs.ToArray(),
            HumanEdited: modelEditedParas > 0,
            TotalParagraphs: totalParas,
            HumanParagraphs: humanParas,
            ModelParagraphs: modelParas,
            ModelEditedParagraphs: modelEditedParas,
            ModelRatio: modelRatio,
            Paragraphs: allParaProv.ToArray());

        // Check total serialized create-work payload fits under 1 MiB without splitting!
        var palette = MapShiyeCoverToDengxiaPalette(staged.CoverColor);
        var manifestCheckBytes = JsonSerializer.SerializeToUtf8Bytes(
            new DengxiaCreateWorkRequest(
                ClientKey: DeterministicClientKey(staged.ManuscriptId, staged.ManuscriptDigest),
                Title: safeTitle,
                Byline: staged.Author ?? "",
                About: staged.Summary ?? "",
                Subject: "笔记",
                Palette: palette,
                Original: "zh-Hans",
                NotesInline: false,
                Model: modelDecl,
                References: [],
                Volumes: preparedVolumes.Select(v => new DengxiaWorkVolumeManifest(v.Slug, v.Title, v.Sha256Digest)).ToArray()),
            CoreJsonContext.Strict.DengxiaCreateWorkRequest);
        if (manifestCheckBytes.Length > NetworkCaps.MaxRequestBytes)
            throw new HostError("PUBLISH_TOO_LARGE", 413);

        // Fetch LIVE groups from Dengxia — NEVER cache, NEVER infer directLive (Issue #340).
        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, PublishGroupsPath, "GET");
        var liveGroups = await FetchLivePublishGroupsAsync(target, authTriple, authConsent, cancellationToken)
            .ConfigureAwait(false);
        if (liveGroups.Length == 0)
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "当前账户在灯下没有可发布的分组。");

        var notice = target.Destination.ConfirmNotice ?? [];
        var noticeHash = HashNotice(notice);

        var ticketId = "pub_" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var pApp = StablePositiveId(target.AppKey);
        var pMs = StablePositiveId(staged.ManuscriptId);
        var pDest = StablePositiveId(target.Destination.Id + "\0" + target.Destination.Origin);
        var pAcc = StablePositiveId(BuildAccountBindingKey(target.AccountSlot.Id, target.AccountSlot.Issuer, target.AccountSlot.ClientId, target.AccountSubject));
        var pDig = StablePositiveId(staged.ManuscriptDigest);
        var pNotice = StablePositiveId(noticeHash);

        lock (publishGate)
        {
            if (FindUnknownPublishLocked(target.AppKey, input.ManuscriptId) != null)
                throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 409);

            // Invalidate any stale open ticket for this manuscript before opening a fresh one.
            var oldKeys = pendingPublishTickets
                .Where(kv => string.Equals(kv.Value.ManuscriptId, input.ManuscriptId, StringComparison.Ordinal))
                .Select(kv => kv.Key).ToArray();
            foreach (var k in oldKeys) pendingPublishTickets.Remove(k);

            var numId = nextNumericPublishTicketId++;
            var initialBinding = new ExternalPublishBinding(pApp, pMs, pDest, pAcc, action, pDig, [], pNotice);
            var (openedState, _) = ExternalPublishPolicy.Step(
                new ExternalPublishMachineState(null, pDig),
                new ExternalPublishEvent.OpenDialog(numId, initialBinding));

            pendingPublishTickets[ticketId] = new PendingPublishTicket
            {
                TicketId = ticketId,
                AppKey = target.AppKey,
                AppIdentity = target.AppIdentity,
                Generation = target.Generation,
                ManuscriptId = staged.ManuscriptId,
                DestinationId = target.Destination.Id,
                DestinationOrigin = target.Destination.Origin,
                AccountSlotId = target.AccountSlot.Id,
                Issuer = target.AccountSlot.Issuer,
                ClientId = target.AccountSlot.ClientId,
                AccountSubject = target.AccountSubject ?? "",
                Action = action,
                ManuscriptDigest = staged.ManuscriptDigest,
                NoticeHash = noticeHash,
                Notice = notice,
                AvailableGroups = liveGroups,
                Title = staged.Title,
                SafeTitle = safeTitle,
                Byline = staged.Author ?? "",
                Summary = staged.Summary ?? "",
                Palette = palette,
                ExistingWorkId = staged.PublishReceipt?.WorkId,
                ExistingVersion = staged.PublishReceipt?.Version,
                ExistingRemoteVersionDigest = staged.PublishReceipt?.RemoteVersionDigest,
                ExistingState = staged.PublishReceipt?.State,
                ExistingUrl = staged.PublishReceipt?.Url,
                Volumes = preparedVolumes.ToArray(),
                ModelDecl = modelDecl,
                Machine = openedState,
                PolicyBinding = initialBinding,
                PolicyDigestId = pDig,
                PolicyNoticeHashId = pNotice,
                PolicyAppId = pApp,
                PolicyManuscriptId = pMs,
                PolicyDestId = pDest,
                PolicyAccountId = pAcc,
                NumericTicketId = numId
            };
        }

        var existingGroupIds = (staged.PublishReceipt?.Groups ?? [])
            .Select(g => g.Id)
            .Where(id => liveGroups.Any(lg => lg.Id == id))
            .ToArray();

        return new PublishPreflightView(
            Ready: true,
            NeedsLogin: false,
            NeedsAccountConsent: false,
            BlockingCode: null,
            BlockingMessage: null,
            UnknownOutcome: false,
            UnknownStage: null,
            TicketId: ticketId,
            Action: actionName,
            ManuscriptId: staged.ManuscriptId,
            Title: staged.Title,
            Byline: staged.Author ?? "",
            Summary: staged.Summary ?? "",
            CoverColor: staged.CoverColor,
            Palette: palette,
            VolumeCount: staged.Volumes.Length,
            TotalChars: totalChars,
            PayloadBytes: inspection.Bytes.Length,
            TotalParagraphs: totalParas,
            HumanParagraphs: humanParas,
            ModelParagraphs: modelParas,
            ModelEditedParagraphs: modelEditedParas,
            ModelRatio: modelRatio,
            ManuscriptDigest: staged.ManuscriptDigest,
            FormatVersion: staged.LastTypeset.FormatVersion,
            TypesetCheckedAt: staged.LastTypeset.CheckedAt,
            DestinationId: target.Destination.Id,
            DestinationOrigin: target.Destination.Origin,
            AccountSlotId: target.AccountSlot.Id,
            Issuer: target.AccountSlot.Issuer,
            AccountDisplayName: target.AccountDisplayName,
            AccountSubject: target.AccountSubject,
            ExistingWorkId: staged.PublishReceipt?.WorkId,
            ExistingVersion: staged.PublishReceipt?.Version,
            ExistingState: staged.PublishReceipt?.State,
            ExistingUrl: staged.PublishReceipt?.Url,
            ExistingGroupIds: existingGroupIds,
            Groups: liveGroups,
            Notice: notice,
            NoticeHash: noticeHash);
    }

    /// <summary>Host R-96, R-97, Shiye R-23, R-24. Trusted UI only. Re-verifies live manuscript digest (rejects
    /// edit-while-open with PUBLISH_DRAFT_CHANGED and zero network traffic), atomically consumes the one-time
    /// confirmation ticket, executes Dengxia OpenWorks.cs submit + publish (or publish_only), handles drops
    /// without auto-retry, and saves receipt solely in Shiye.</summary>
    public async Task<PublishExecuteResult> ExecutePublishAsync(
        PublishExecuteInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable || !PrivateDirectory(directory)) throw new HostError("READ_ONLY");
        if (input == null || string.IsNullOrWhiteSpace(input.TicketId))
            throw new HostError("BAD_INPUT", 400);
        storage?.Require(StorageWork.Change);

        PendingPublishTicket ticket;
        long[] normalizedGroups;
        PublishReceiptGroup[] resolvedGroupObjs;

        // Phase 1: Validate ticket & user selections BEFORE touching worker/network.
        lock (publishGate)
        {
            if (!publishLedgerReadable) throw new HostError("READ_ONLY");
            if (!pendingPublishTickets.TryGetValue(input.TicketId, out var found))
                throw new HostError("PUBLISH_CONSUMED", 409);
            if (found.Action is not (ExternalPublishAction.SubmitAndPublish or ExternalPublishAction.PublishOnly))
                throw new HostError("BAD_INPUT", 400);
            if (FindUnknownPublishLocked(found.AppKey, found.ManuscriptId) != null)
                throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 409);
            if (found.Machine.Ticket is not { State: ExternalPublishTicketState.Pending })
                throw new HostError("PUBLISH_CONSUMED", 409);
            if (found.Notice.Length > 0 && !input.NoticeChecked)
                throw new HostError("PUBLISH_NOTICE_REQUIRED", 400);
            if (input.Groups is not { Length: > 0 })
                throw new HostError("BAD_INPUT", 400);

            var availMap = found.AvailableGroups.ToDictionary(g => g.Id, g => g.Name);
            var dedup = new List<long>();
            var seen = new HashSet<long>();
            foreach (var gid in input.Groups)
            {
                if (!availMap.ContainsKey(gid)) throw new HostError("BAD_INPUT", 400);
                if (seen.Add(gid)) dedup.Add(gid);
            }
            normalizedGroups = dedup.ToArray();
            resolvedGroupObjs = normalizedGroups.Select(id => new PublishReceiptGroup(id, availMap[id])).ToArray();
            ticket = found;
        }

        // Phase 2: Re-verify live target & LIVE manuscript digest from Shiye worker BEFORE consuming or sending!
        var target = TryResolveShiyeTypesetTarget(ticket.ManuscriptId, ticket.DestinationId, ticket.AccountSlotId, out _, out _);
        if (target == null || target.Generation != ticket.Generation || target.AppKey != ticket.AppKey)
            throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);
        if (!string.Equals(target.AccountSubject ?? "", ticket.AccountSubject, StringComparison.Ordinal))
            throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);

        var digestReq = JsonSerializer.SerializeToElement(
            new ManuscriptPublishDigestInput(ticket.ManuscriptId),
            CoreJsonContext.Strict.ManuscriptPublishDigestInput);
        var digestReply = await CallHostWorkerAsync(
            target.AppKey, target.Generation, "manuscriptPublishDigest", digestReq, cancellationToken)
            .ConfigureAwait(false);
        if (digestReply.TryGetProperty("refused", out var dRef) && dRef.ValueKind == JsonValueKind.String)
            throw new HostError("NOT_FOUND", 404);

        var liveDigest = digestReply.TryGetProperty("manuscriptDigest", out var ldEl) && ldEl.ValueKind == JsonValueKind.String
            ? ldEl.GetString() ?? "" : "";
        var liveTypesetOk = digestReply.TryGetProperty("typesetOk", out var toEl) && toEl.ValueKind == JsonValueKind.True;
        var liveTypesetDigest = digestReply.TryGetProperty("typesetDigest", out var tdEl) && tdEl.ValueKind == JsonValueKind.String
            ? tdEl.GetString() ?? "" : "";

        // Phase 3: Atomically validate against Lean-mirrored ExternalPublishPolicy and consume ticket ONCE!
        ExternalPublishBinding confirmedBinding;
        lock (publishGate)
        {
            if (FindUnknownPublishLocked(ticket.AppKey, ticket.ManuscriptId) != null)
                throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 409);
            if (!pendingPublishTickets.TryGetValue(input.TicketId, out var current) ||
                !ReferenceEquals(current, ticket) ||
                current.Machine.Ticket is not { State: ExternalPublishTicketState.Pending })
            {
                throw new HostError("PUBLISH_CONSUMED", 409);
            }

            var liveDigestId = string.Equals(liveDigest, ticket.ManuscriptDigest, StringComparison.Ordinal)
                ? ticket.PolicyDigestId
                : StablePositiveId(liveDigest + "\0changed");

            confirmedBinding = ticket.PolicyBinding with { Groups = normalizedGroups };
            // Bind exact confirmed groups onto the pending ticket before confirming & executing Step 1.
            var reboundTicket = ticket.Machine.Ticket with { Binding = confirmedBinding };
            var stateWithGroups = ticket.Machine with { Ticket = reboundTicket };

            var (afterConfirm, confirmOutcome) = ExternalPublishPolicy.Step(
                stateWithGroups,
                new ExternalPublishEvent.ConfirmDialog(input.NoticeChecked || ticket.Notice.Length == 0, liveDigestId));
            ticket.Machine = afterConfirm;

            if (confirmOutcome.Wire == "rejected:deny_draft_changed_reconfirm")
            {
                pendingPublishTickets.Remove(input.TicketId);
                throw new HostError("PUBLISH_DRAFT_CHANGED", 409);
            }
            if (confirmOutcome.Wire != "confirmed")
            {
                pendingPublishTickets.Remove(input.TicketId);
                throw new HostError("PUBLISH_CONSUMED", 409);
            }

            var preflightStillOk = liveTypesetOk && string.Equals(liveTypesetDigest, liveDigest, StringComparison.Ordinal);
            var (afterExec1, exec1Outcome) = ExternalPublishPolicy.Step(
                ticket.Machine,
                new ExternalPublishEvent.ExecuteStep1(
                    ExternalPublishChannel.TrustedPublishUi,
                    PreflightOk: preflightStillOk,
                    AppActive: true,
                    AccountReady: true,
                    LiveDigest: liveDigestId,
                    SendBinding: confirmedBinding));
            ticket.Machine = afterExec1;
            ticket.PolicyBinding = confirmedBinding;

            if (!exec1Outcome.Wire.StartsWith("sent1:", StringComparison.Ordinal))
            {
                pendingPublishTickets.Remove(input.TicketId);
                throw exec1Outcome.Wire switch
                {
                    "rejected:deny_draft_changed_reconfirm" => new HostError("PUBLISH_DRAFT_CHANGED", 409),
                    "rejected:deny_preflight_failed" => new HostError("PUBLISH_PREFLIGHT_FAILED", 409),
                    "rejected:deny_notice_unchecked" => new HostError("PUBLISH_NOTICE_REQUIRED", 400),
                    _ => new HostError("PUBLISH_CONSUMED", 409)
                };
            }
            // Ticket is now atomically Consumed (submitCount == 1 or publishCount == 1); remove from pending map so it can NEVER be reused!
            pendingPublishTickets.Remove(input.TicketId);
        }

        // Phase 4: Execute Dengxia OpenWorks.cs 2-step flow (or step 2 only for publish_only).
        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, PublishWorksBasePath, "POST");

        var clientKey = DeterministicClientKey(ticket.ManuscriptId, ticket.ManuscriptDigest);
        var nowIso = NetworkClock.GetUtcNow().ToString("O");
        string? workId = ticket.ExistingWorkId;
        int? versionNum = ticket.ExistingVersion;
        string remoteVersionDigest = ticket.ExistingRemoteVersionDigest ?? "";
        string workUrl = ticket.ExistingUrl ?? (workId != null ? $"/w/{workId}" : "");
        string currentStage = ticket.Action == ExternalPublishAction.PublishOnly ? "publish" : "submit";
        string remoteState = ticket.ExistingState ?? "draft";

        async Task MarkUnknownAndThrowAsync(string stage)
        {
            var ts = NetworkClock.GetUtcNow().ToString("O");
            var unknownEntry = new PersistedUnknownPublish(
                AppKey: ticket.AppKey,
                ManuscriptId: ticket.ManuscriptId,
                DestinationId: ticket.DestinationId,
                DestinationOrigin: ticket.DestinationOrigin,
                AccountSlotId: ticket.AccountSlotId,
                Issuer: ticket.Issuer,
                ClientId: ticket.ClientId,
                AccountSubject: ticket.AccountSubject,
                Action: ticket.Action == ExternalPublishAction.PublishOnly ? "publish_only" : "submit_and_publish",
                Stage: stage,
                ManuscriptDigest: ticket.ManuscriptDigest,
                ClientKey: clientKey,
                WorkId: workId,
                Version: versionNum,
                RemoteVersionDigest: string.IsNullOrEmpty(remoteVersionDigest) ? null : remoteVersionDigest,
                Title: ticket.Title,
                Byline: ticket.Byline,
                Groups: normalizedGroups,
                GroupNames: resolvedGroupObjs.Select(g => g.Name).ToArray(),
                OccurredAt: ts);

            lock (publishGate)
            {
                (ticket.Machine, _) = ExternalPublishPolicy.Step(
                    ticket.Machine,
                    new ExternalPublishEvent.NetworkDropped(stage == "publish" ? ExternalPublishDropStage.Publish : ExternalPublishDropStage.Submit));
                RecordUnknownPublishLocked(unknownEntry);
            }

            try
            {
                var unknownReceipt = new StagedPublishReceiptWire(
                    WorkId: workId,
                    Version: versionNum,
                    RemoteVersionDigest: remoteVersionDigest,
                    ManuscriptDigest: ticket.ManuscriptDigest,
                    State: "unknown",
                    UnknownStage: stage,
                    Reason: stage == "publish" ? "上架途中网络中断，结果不明，请先查询远端状态。" : "提交途中网络中断，结果不明，请先查询远端状态。",
                    Groups: resolvedGroupObjs,
                    Url: workUrl,
                    DestinationOrigin: ticket.DestinationOrigin,
                    PublishedAt: "",
                    UpdatedAt: ts);
                await SavePublishReceiptToWorkerAsync(
                    target.AppKey, target.Generation, ticket.ManuscriptId,
                    unknownReceipt, clear: false, updateLastPublished: false, CancellationToken.None).ConfigureAwait(false);
            }
            catch { /* Best-effort UI mirror; authoritative unknownOutcome is already persisted in external-publish-ledger.json */ }

            throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 502,
                new PublishUnknownDetail(stage, ticket.ManuscriptId, workId, versionNum));
        }

        try
        {
            if (ticket.Action == ExternalPublishAction.SubmitAndPublish)
            {
                // Step 1a: POST /open/v1/works (new work) OR POST /open/v1/works/{work}/versions (new version).
                var volManifests = ticket.Volumes
                    .Select(v => new DengxiaWorkVolumeManifest(v.Slug, v.Title, v.Sha256Digest))
                    .ToArray();
                string step1Path;
                byte[] step1Body;
                if (string.IsNullOrEmpty(workId))
                {
                    step1Path = PublishWorksBasePath;
                    step1Body = JsonSerializer.SerializeToUtf8Bytes(
                        new DengxiaCreateWorkRequest(
                            ClientKey: clientKey,
                            Title: ticket.SafeTitle,
                            Byline: ticket.Byline,
                            About: ticket.Summary,
                            Subject: "笔记",
                            Palette: ticket.Palette,
                            Original: "zh-Hans",
                            NotesInline: false,
                            Model: ticket.ModelDecl!,
                            References: [],
                            Volumes: volManifests),
                        CoreJsonContext.Strict.DengxiaCreateWorkRequest);
                }
                else
                {
                    step1Path = $"{PublishWorksBasePath}/{workId}/versions";
                    step1Body = JsonSerializer.SerializeToUtf8Bytes(
                        new DengxiaCreateVersionRequest(
                            Base: string.IsNullOrEmpty(remoteVersionDigest) ? null : remoteVersionDigest,
                            Title: ticket.SafeTitle,
                            Byline: ticket.Byline,
                            About: ticket.Summary,
                            Subject: "笔记",
                            Palette: ticket.Palette,
                            Original: "zh-Hans",
                            NotesInline: false,
                            Model: ticket.ModelDecl!,
                            References: [],
                            Volumes: volManifests),
                        CoreJsonContext.Strict.DengxiaCreateVersionRequest);
                }

                var createSent = await SendPublishHttpAsync(
                    target, authTriple, authConsent, step1Path, "POST", step1Body,
                    requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
                if (createSent.Response.Status < 200 || createSent.Response.Status >= 300)
                    throw MapPublishHttpStatusError(createSent.Response.Status);

                var missingVols = new List<string>();
                using (var doc = JsonDocument.Parse(createSent.Response.Body))
                {
                    var root = doc.RootElement;
                    workId = root.GetProperty("work").GetString() ?? throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);
                    versionNum = root.GetProperty("version").GetInt32();
                    remoteVersionDigest = root.GetProperty("digest").GetString() ?? "";
                    remoteState = root.TryGetProperty("state", out var stEl) && stEl.ValueKind == JsonValueKind.String
                        ? stEl.GetString() ?? "draft" : "draft";
                    workUrl = root.TryGetProperty("url", out var uEl) && uEl.ValueKind == JsonValueKind.String
                        ? uEl.GetString() ?? $"/w/{workId}" : $"/w/{workId}";
                    if (root.TryGetProperty("missing", out var mArr) && mArr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var m in mArr.EnumerateArray())
                            if (m.ValueKind == JsonValueKind.String && m.GetString() is { Length: > 0 } slug)
                                missingVols.Add(slug);
                    }
                }

                // Step 1b: Upload ONLY missing volumes (skipped automatically on idempotent hits where missing == []).
                if (remoteState == "draft")
                {
                    var bySlug = ticket.Volumes.ToDictionary(v => v.Slug, StringComparer.Ordinal);
                    foreach (var slug in missingVols)
                    {
                        if (!bySlug.TryGetValue(slug, out var volBody)) continue;
                        var uploadPath = $"{PublishWorksBasePath}/{workId}/versions/{versionNum}/volumes/{slug}";
                        var uploadBytes = JsonSerializer.SerializeToUtf8Bytes(
                            new DengxiaUploadVolumeRequest(volBody.NormalizedMarkdown),
                            CoreJsonContext.Strict.DengxiaUploadVolumeRequest);
                        var upSent = await SendPublishHttpAsync(
                            target, authTriple, authConsent, uploadPath, "PUT", uploadBytes,
                            requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
                        if (upSent.Response.Status < 200 || upSent.Response.Status >= 300)
                            throw MapPublishHttpStatusError(upSent.Response.Status);
                    }

                    // Step 1c: POST /open/v1/works/{work}/versions/{n}/finish -> ready.
                    var finishPath = $"{PublishWorksBasePath}/{workId}/versions/{versionNum}/finish";
                    var finSent = await SendPublishHttpAsync(
                        target, authTriple, authConsent, finishPath, "POST", Encoding.UTF8.GetBytes("{}"),
                        requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
                    if (finSent.Response.Status < 200 || finSent.Response.Status >= 300)
                        throw MapPublishHttpStatusError(finSent.Response.Status);
                    using (var fDoc = JsonDocument.Parse(finSent.Response.Body))
                    {
                        if (fDoc.RootElement.TryGetProperty("state", out var fst) && fst.ValueKind == JsonValueKind.String)
                            remoteState = fst.GetString() ?? "ready";
                        if (fDoc.RootElement.TryGetProperty("digest", out var fdig) && fdig.ValueKind == JsonValueKind.String)
                            remoteVersionDigest = fdig.GetString() ?? remoteVersionDigest;
                    }
                }

                // Transition policy state machine: step1Succeeded.
                (ticket.Machine, _) = ExternalPublishPolicy.Step(ticket.Machine, new ExternalPublishEvent.Step1Succeeded());

                // Persist intermediate receipt immediately BEFORE Step 2 so even if Step 2 fails cleanly,
                // Shiye accurately shows "已提交、未上架" (ready) and lets the user complete Step 2!
                var step1Receipt = new StagedPublishReceiptWire(
                    WorkId: workId,
                    Version: versionNum,
                    RemoteVersionDigest: remoteVersionDigest,
                    ManuscriptDigest: ticket.ManuscriptDigest,
                    State: remoteState,
                    UnknownStage: null,
                    Reason: null,
                    Groups: resolvedGroupObjs,
                    Url: workUrl,
                    DestinationOrigin: ticket.DestinationOrigin,
                    PublishedAt: remoteState is "live" or "review" ? nowIso : "",
                    UpdatedAt: nowIso);
                var savedStep1 = await SavePublishReceiptToWorkerAsync(
                    target.AppKey, target.Generation, ticket.ManuscriptId,
                    step1Receipt, clear: false, updateLastPublished: remoteState is "live" or "review", cancellationToken)
                    .ConfigureAwait(false);

                // If idempotent submit returned a version ALREADY live or in review, settle without creating a duplicate or re-publishing!
                if (remoteState is "live" or "review")
                {
                    return new PublishExecuteResult(
                        Ok: true,
                        Outcome: remoteState,
                        UnknownStage: null,
                        WorkId: workId,
                        Version: versionNum,
                        State: remoteState,
                        Url: workUrl,
                        Reason: null,
                        Message: remoteState == "live" ? "该版本已在线上，未产生重复版本。" : "该版本已在审核中，未产生重复版本。",
                        Receipt: savedStep1);
                }

                // Step 2 guard via Lean-mirrored policy state machine (ensures exact confirmed digest & groups).
                var (afterStep2Gate, step2Out) = ExternalPublishPolicy.Step(
                    ticket.Machine,
                    new ExternalPublishEvent.ExecuteStep2Publish(confirmedBinding));
                ticket.Machine = afterStep2Gate;
                if (!step2Out.Wire.StartsWith("sent2:", StringComparison.Ordinal))
                    throw new HostError("PUBLISH_CONSUMED", 409);
            }

            // Step 2: POST /open/v1/works/{work}/versions/{n}/publish with EXACT confirmed groups, digest & notice flags.
            currentStage = "publish";
            var publishPath = $"{PublishWorksBasePath}/{workId}/versions/{versionNum}/publish";
            var publishBody = JsonSerializer.SerializeToUtf8Bytes(
                new DengxiaPublishVersionRequest(
                    Groups: normalizedGroups,
                    Digest: remoteVersionDigest,
                    ConfirmOriginal: true,
                    ConfirmNoAdvice: true),
                CoreJsonContext.Strict.DengxiaPublishVersionRequest);

            var pubSent = await SendPublishHttpAsync(
                target, authTriple, authConsent, publishPath, "POST", publishBody,
                requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
            if (pubSent.Response.Status < 200 || pubSent.Response.Status >= 300)
                throw MapPublishHttpStatusError(pubSent.Response.Status);

            using (var pDoc = JsonDocument.Parse(pubSent.Response.Body))
            {
                var root = pDoc.RootElement;
                remoteState = root.TryGetProperty("state", out var stEl) && stEl.ValueKind == JsonValueKind.String
                    ? stEl.GetString() ?? "review" : "review";
                if (root.TryGetProperty("url", out var uEl) && uEl.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(uEl.GetString()))
                    workUrl = uEl.GetString()!;
            }

            (ticket.Machine, _) = ExternalPublishPolicy.Step(
                ticket.Machine,
                ticket.Action == ExternalPublishAction.PublishOnly
                    ? new ExternalPublishEvent.Step1Succeeded()
                    : new ExternalPublishEvent.Step2Succeeded());

            var doneTs = NetworkClock.GetUtcNow().ToString("O");
            var finalReceipt = new StagedPublishReceiptWire(
                WorkId: workId,
                Version: versionNum,
                RemoteVersionDigest: remoteVersionDigest,
                ManuscriptDigest: ticket.ManuscriptDigest,
                State: remoteState,
                UnknownStage: null,
                Reason: null,
                Groups: resolvedGroupObjs,
                Url: workUrl,
                DestinationOrigin: ticket.DestinationOrigin,
                PublishedAt: doneTs,
                UpdatedAt: doneTs);
            var savedFinal = await SavePublishReceiptToWorkerAsync(
                target.AppKey, target.Generation, ticket.ManuscriptId,
                finalReceipt, clear: false, updateLastPublished: true, cancellationToken).ConfigureAwait(false);

            return new PublishExecuteResult(
                Ok: true,
                Outcome: remoteState,
                UnknownStage: null,
                WorkId: workId,
                Version: versionNum,
                State: remoteState,
                Url: workUrl,
                Reason: null,
                Message: remoteState == "live" ? "已发布到灯下并上线。" : "已提交到灯下，正在等待审核。",
                Receipt: savedFinal);
        }
        catch (AppNetworkTransportException)
        {
            await MarkUnknownAndThrowAsync(currentStage).ConfigureAwait(false);
            throw; // unreachable
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            await MarkUnknownAndThrowAsync(currentStage).ConfigureAwait(false);
            throw; // unreachable
        }
        catch (JsonException)
        {
            throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);
        }
    }

    /// <summary>Host R-97, Shiye R-24. Trusted UI only. Strictly READ-ONLY remote query
    /// (<c>GET /open/v1/works/{work}</c> or <c>GET /open/v1/works</c>). Resolves unknown outcomes after network
    /// drops without ever sending a write request, and also refreshes receipt status (e.g. review -> live/rejected).</summary>
    public async Task<PublishReconcileResult> ReconcilePublishAsync(
        PublishReconcileInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable) throw new HostError("READ_ONLY");
        if (input == null || !ValidManuscriptId(input.ManuscriptId))
            throw new HostError("BAD_INPUT", 400);

        var target = TryResolveShiyeTypesetTarget(input.ManuscriptId, input.DestinationId, input.AccountSlotId, out _, out _);
        if (target == null) throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);

        PersistedUnknownPublish? unknown;
        lock (publishGate)
        {
            if (!publishLedgerReadable) throw new HostError("READ_ONLY");
            unknown = FindUnknownPublishLocked(target.AppKey, input.ManuscriptId);
        }

        // Read current local manuscript digest & receipt from Shiye worker.
        var digestReq = JsonSerializer.SerializeToElement(
            new ManuscriptPublishDigestInput(input.ManuscriptId),
            CoreJsonContext.Strict.ManuscriptPublishDigestInput);
        var digestReply = await CallHostWorkerAsync(
            target.AppKey, target.Generation, "manuscriptPublishDigest", digestReq, cancellationToken)
            .ConfigureAwait(false);
        if (digestReply.TryGetProperty("refused", out var dRef) && dRef.ValueKind == JsonValueKind.String)
            throw new HostError("NOT_FOUND", 404);

        var currentMsDigest = digestReply.TryGetProperty("manuscriptDigest", out var mdEl) && mdEl.ValueKind == JsonValueKind.String
            ? mdEl.GetString() ?? "" : "";
        PublishReceiptView? existingReceipt = digestReply.TryGetProperty("publishReceipt", out var prEl) && prEl.ValueKind == JsonValueKind.Object
            ? ParsePublishReceiptView(prEl) : null;

        var targetWorkId = unknown?.WorkId ?? existingReceipt?.WorkId;
        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, PublishWorksBasePath, "GET");

        string? foundWorkId = null;
        int? foundVersion = null;
        string foundDigest = "";
        string foundState = "";
        string? foundNote = null;
        string foundUrl = "";
        PublishReceiptGroup[] foundGroups = [];
        string foundPublishedAt = existingReceipt?.PublishedAt ?? "";

        try
        {
            if (!string.IsNullOrEmpty(targetWorkId))
            {
                var detailSent = await SendPublishHttpAsync(
                    target, authTriple, authConsent, $"{PublishWorksBasePath}/{targetWorkId}", "GET", null,
                    requireConfirmRule: false, cancellationToken).ConfigureAwait(false);
                if (detailSent.Response.Status == 200)
                {
                    using var doc = JsonDocument.Parse(detailSent.Response.Body);
                    ExtractWorkDetail(doc.RootElement, unknown?.Version ?? existingReceipt?.Version,
                        unknown?.RemoteVersionDigest ?? existingReceipt?.RemoteVersionDigest,
                        out foundWorkId, out foundVersion, out foundDigest, out foundState, out foundNote, out foundUrl, out foundGroups, out var decidedAt);
                    if (!string.IsNullOrEmpty(decidedAt)) foundPublishedAt = decidedAt;
                }
                else if (detailSent.Response.Status != 404)
                {
                    throw MapPublishHttpStatusError(detailSent.Response.Status);
                }
            }
            else if (unknown != null)
            {
                // Brand-new work dropped before Longe received workId: query GET /open/v1/works read-only!
                var listSent = await SendPublishHttpAsync(
                    target, authTriple, authConsent, PublishWorksBasePath, "GET", null,
                    requireConfirmRule: false, cancellationToken).ConfigureAwait(false);
                if (listSent.Response.Status < 200 || listSent.Response.Status >= 300)
                    throw MapPublishHttpStatusError(listSent.Response.Status);

                using var listDoc = JsonDocument.Parse(listSent.Response.Body);
                if (listDoc.RootElement.TryGetProperty("works", out var worksArr) && worksArr.ValueKind == JsonValueKind.Array)
                {
                    string? matchedId = null;
                    foreach (var w in worksArr.EnumerateArray())
                    {
                        if (w.ValueKind != JsonValueKind.Object) continue;
                        var wid = w.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.String ? idEl.GetString() : null;
                        var ck = w.TryGetProperty("clientKey", out var ckEl) && ckEl.ValueKind == JsonValueKind.String ? ckEl.GetString() : null;
                        var wTitle = w.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String ? tEl.GetString() : null;
                        var wByline = w.TryGetProperty("byline", out var bEl) && bEl.ValueKind == JsonValueKind.String ? bEl.GetString() : null;
                        if (wid != null &&
                            ((!string.IsNullOrEmpty(ck) && string.Equals(ck, unknown.ClientKey, StringComparison.Ordinal)) ||
                             (string.Equals(wTitle, SafeDengxiaBookTitle(unknown.Title), StringComparison.Ordinal) &&
                              string.Equals(wByline ?? "", unknown.Byline ?? "", StringComparison.Ordinal))))
                        {
                            matchedId = wid;
                            break;
                        }
                    }

                    if (!string.IsNullOrEmpty(matchedId))
                    {
                        var detailSent = await SendPublishHttpAsync(
                            target, authTriple, authConsent, $"{PublishWorksBasePath}/{matchedId}", "GET", null,
                            requireConfirmRule: false, cancellationToken).ConfigureAwait(false);
                        if (detailSent.Response.Status == 200)
                        {
                            using var dDoc = JsonDocument.Parse(detailSent.Response.Body);
                            ExtractWorkDetail(dDoc.RootElement, null, null,
                                out foundWorkId, out foundVersion, out foundDigest, out foundState, out foundNote, out foundUrl, out foundGroups, out var decidedAt);
                            if (!string.IsNullOrEmpty(decidedAt)) foundPublishedAt = decidedAt;
                        }
                    }
                }
            }
            else
            {
                return new PublishReconcileResult(false, false, "not_found", "none", "尚无已发布记录。", existingReceipt);
            }
        }
        catch (AppNetworkTransportException err)
        {
            throw new HostError(err.Code, StatusForNetworkError(err.Code));
        }
        catch (JsonException)
        {
            throw new HostError("PUBLISH_UPSTREAM_FAILED", 502);
        }

        // Authoritative remote state confirmed -> clear unknownOutcome in ledger!
        var wasUnknown = unknown != null;
        if (wasUnknown)
        {
            lock (publishGate) ClearUnknownPublishLocked(target.AppKey, input.ManuscriptId);
        }

        var nowTs = NetworkClock.GetUtcNow().ToString("O");
        if (string.IsNullOrEmpty(foundWorkId))
        {
            // Remote confirmed the work was NOT created. Clear the unknown receipt so user can reconfirm and publish.
            if (wasUnknown)
            {
                await SavePublishReceiptToWorkerAsync(
                    target.AppKey, target.Generation, input.ManuscriptId,
                    null, clear: true, updateLastPublished: false, cancellationToken).ConfigureAwait(false);
            }
            return new PublishReconcileResult(
                Found: false,
                WasUnknown: wasUnknown,
                RemoteState: "not_found",
                NextAction: "reconfirm_and_submit",
                Message: "远端未查到本次提交，请重新确认后再决定是否发布。",
                Receipt: null);
        }

        var receiptMsDigest = unknown?.ManuscriptDigest ?? existingReceipt?.ManuscriptDigest ?? currentMsDigest;
        var nextAction = foundState switch
        {
            "ready" => "complete_publish",
            "draft" => "reconfirm_and_submit",
            _ => "none"
        };
        var msg = foundState switch
        {
            "live" => "远端已确认上架（已收尾，无需重发）。",
            "review" => "远端已确认进入审核中（无需重发）。",
            "ready" => "远端已收到这一版但尚未上架，可直接补办上架，无需重复提交。",
            "rejected" => string.IsNullOrEmpty(foundNote) ? "远端已退回这一版。" : $"远端已退回：{foundNote}",
            "withdrawn" => "该书稿已撤回下架。",
            "draft" => "远端仅建了草稿版本且尚未收口，请重新确认发布以续传剩余分卷。",
            _ => $"远端当前状态：{foundState}"
        };

        var updatedReceipt = new StagedPublishReceiptWire(
            WorkId: foundWorkId,
            Version: foundVersion,
            RemoteVersionDigest: foundDigest,
            ManuscriptDigest: receiptMsDigest,
            State: foundState,
            UnknownStage: null,
            Reason: foundNote,
            Groups: foundGroups.Length > 0 ? foundGroups : (existingReceipt?.Groups ?? []),
            Url: foundUrl,
            DestinationOrigin: target.Destination.Origin,
            PublishedAt: !string.IsNullOrEmpty(foundPublishedAt) ? foundPublishedAt : (foundState is "live" or "review" ? nowTs : ""),
            UpdatedAt: nowTs);

        var saved = await SavePublishReceiptToWorkerAsync(
            target.AppKey, target.Generation, input.ManuscriptId,
            updatedReceipt, clear: false, updateLastPublished: foundState is "live" or "review", cancellationToken)
            .ConfigureAwait(false);

        return new PublishReconcileResult(
            Found: true,
            WasUnknown: wasUnknown,
            RemoteState: foundState,
            NextAction: nextAction,
            Message: msg,
            Receipt: saved);
    }

    private static void ExtractWorkDetail(
        JsonElement root,
        int? preferredVersion,
        string? preferredDigest,
        out string workId,
        out int? version,
        out string digest,
        out string state,
        out string? note,
        out string url,
        out PublishReceiptGroup[] groups,
        out string? decidedAt)
    {
        workId = root.GetProperty("id").GetString() ?? "";
        url = root.TryGetProperty("url", out var uEl) && uEl.ValueKind == JsonValueKind.String
            ? uEl.GetString() ?? $"/w/{workId}" : $"/w/{workId}";
        var groupList = new List<PublishReceiptGroup>();
        if (root.TryGetProperty("groups", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var g in gArr.EnumerateArray())
            {
                if (g.ValueKind == JsonValueKind.Object &&
                    g.TryGetProperty("id", out var gi) && gi.TryGetInt64(out var gid))
                {
                    var gn = g.TryGetProperty("name", out var gnEl) && gnEl.ValueKind == JsonValueKind.String ? gnEl.GetString() ?? "" : "";
                    groupList.Add(new PublishReceiptGroup(gid, gn));
                }
            }
        }
        groups = groupList.ToArray();

        version = null;
        digest = "";
        state = "";
        note = null;
        decidedAt = null;
        if (root.TryGetProperty("versions", out var vArr) && vArr.ValueKind == JsonValueKind.Array)
        {
            JsonElement? chosen = null;
            JsonElement? latest = null;
            foreach (var v in vArr.EnumerateArray())
            {
                if (v.ValueKind != JsonValueKind.Object) continue;
                latest = v;
                var vNum = v.TryGetProperty("version", out var vn) && vn.TryGetInt32(out var n) ? n : 0;
                var vDig = v.TryGetProperty("digest", out var vd) && vd.ValueKind == JsonValueKind.String ? vd.GetString() ?? "" : "";
                if (!string.IsNullOrEmpty(preferredDigest) && string.Equals(vDig, preferredDigest, StringComparison.Ordinal))
                    chosen = v;
                else if (chosen == null && preferredVersion is { } pv && vNum == pv)
                    chosen = v;
            }
            var target = chosen ?? latest;
            if (target is { } tv)
            {
                version = tv.TryGetProperty("version", out var vn) && vn.TryGetInt32(out var n) ? n : null;
                digest = tv.TryGetProperty("digest", out var vd) && vd.ValueKind == JsonValueKind.String ? vd.GetString() ?? "" : "";
                state = tv.TryGetProperty("state", out var vs) && vs.ValueKind == JsonValueKind.String ? vs.GetString() ?? "" : "";
                note = tv.TryGetProperty("note", out var vnote) && vnote.ValueKind == JsonValueKind.String ? vnote.GetString() : null;
                decidedAt = tv.TryGetProperty("decidedAt", out var vdec) && vdec.ValueKind == JsonValueKind.String
                    ? vdec.GetString()
                    : (tv.TryGetProperty("askedAt", out var vask) && vask.ValueKind == JsonValueKind.String ? vask.GetString() : null);
            }
        }
    }

    /// <summary>Host R-96. Trusted UI only. Explicitly cancels/invalidates an open confirmation ticket.</summary>
    public bool CancelPublishTicket(PublishCancelInput input)
    {
        if (input == null || string.IsNullOrWhiteSpace(input.TicketId)) return false;
        lock (publishGate)
        {
            if (pendingPublishTickets.Remove(input.TicketId, out var ticket))
            {
                (ticket.Machine, _) = ExternalPublishPolicy.Step(ticket.Machine, new ExternalPublishEvent.CancelDialog());
                return true;
            }
            return false;
        }
    }

    /// <summary>Host R-96, Shiye R-24. Trusted UI only. Prepares a live-groups change confirmation ticket.</summary>
    public async Task<PublishGroupsPrepareView> PrepareChangeGroupsAsync(
        PublishGroupsPrepareInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable) throw new HostError("READ_ONLY");
        if (input == null || !ValidManuscriptId(input.ManuscriptId))
            throw new HostError("BAD_INPUT", 400);

        var target = TryResolveShiyeTypesetTarget(input.ManuscriptId, input.DestinationId, input.AccountSlotId, out _, out _);
        if (target == null) throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);

        lock (publishGate)
        {
            if (!publishLedgerReadable) throw new HostError("READ_ONLY");
            if (FindUnknownPublishLocked(target.AppKey, input.ManuscriptId) != null)
                throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 409);
        }

        var digestReq = JsonSerializer.SerializeToElement(
            new ManuscriptPublishDigestInput(input.ManuscriptId),
            CoreJsonContext.Strict.ManuscriptPublishDigestInput);
        var digestReply = await CallHostWorkerAsync(
            target.AppKey, target.Generation, "manuscriptPublishDigest", digestReq, cancellationToken)
            .ConfigureAwait(false);
        if (digestReply.TryGetProperty("refused", out var dRef) && dRef.ValueKind == JsonValueKind.String)
            throw new HostError("NOT_FOUND", 404);

        var title = digestReply.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String ? tEl.GetString() ?? "" : "";
        var receipt = digestReply.TryGetProperty("publishReceipt", out var prEl) && prEl.ValueKind == JsonValueKind.Object
            ? ParsePublishReceiptView(prEl) : null;
        if (receipt == null || string.IsNullOrEmpty(receipt.WorkId))
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "这份书稿尚未发布到灯下，不能修改分组。");

        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, PublishGroupsPath, "GET");
        var liveGroups = await FetchLivePublishGroupsAsync(target, authTriple, authConsent, cancellationToken)
            .ConfigureAwait(false);
        if (liveGroups.Length == 0)
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "当前账户在灯下没有可用分组。");

        var ticketId = "grp_" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var notice = target.Destination.ConfirmNotice ?? [];
        var noticeHash = HashNotice(notice);
        var pApp = StablePositiveId(target.AppKey);
        var pMs = StablePositiveId(input.ManuscriptId);
        var pDest = StablePositiveId(target.Destination.Id + "\0" + target.Destination.Origin);
        var pAcc = StablePositiveId(BuildAccountBindingKey(target.AccountSlot.Id, target.AccountSlot.Issuer, target.AccountSlot.ClientId, target.AccountSubject));
        var pDig = StablePositiveId(receipt.ManuscriptDigest);
        var pNotice = StablePositiveId(noticeHash);

        lock (publishGate)
        {
            var numId = nextNumericPublishTicketId++;
            var binding = new ExternalPublishBinding(pApp, pMs, pDest, pAcc, ExternalPublishAction.ChangeGroups, pDig, [], pNotice);
            var (openedState, _) = ExternalPublishPolicy.Step(
                new ExternalPublishMachineState(null, pDig),
                new ExternalPublishEvent.OpenDialog(numId, binding));

            pendingPublishTickets[ticketId] = new PendingPublishTicket
            {
                TicketId = ticketId,
                AppKey = target.AppKey,
                AppIdentity = target.AppIdentity,
                Generation = target.Generation,
                ManuscriptId = input.ManuscriptId,
                DestinationId = target.Destination.Id,
                DestinationOrigin = target.Destination.Origin,
                AccountSlotId = target.AccountSlot.Id,
                Issuer = target.AccountSlot.Issuer,
                ClientId = target.AccountSlot.ClientId,
                AccountSubject = target.AccountSubject ?? "",
                Action = ExternalPublishAction.ChangeGroups,
                ManuscriptDigest = receipt.ManuscriptDigest,
                NoticeHash = noticeHash,
                Notice = notice,
                AvailableGroups = liveGroups,
                Title = title,
                SafeTitle = SafeDengxiaBookTitle(title),
                Byline = "",
                Summary = "",
                Palette = "mo",
                ExistingWorkId = receipt.WorkId,
                ExistingVersion = receipt.Version,
                ExistingRemoteVersionDigest = receipt.RemoteVersionDigest,
                ExistingState = receipt.State,
                ExistingUrl = receipt.Url,
                Machine = openedState,
                PolicyBinding = binding,
                PolicyDigestId = pDig,
                PolicyNoticeHashId = pNotice,
                PolicyAppId = pApp,
                PolicyManuscriptId = pMs,
                PolicyDestId = pDest,
                PolicyAccountId = pAcc,
                NumericTicketId = numId
            };
        }

        return new PublishGroupsPrepareView(
            TicketId: ticketId,
            ManuscriptId: input.ManuscriptId,
            Title: title,
            WorkId: receipt.WorkId,
            Url: receipt.Url,
            State: receipt.State,
            DestinationOrigin: target.Destination.Origin,
            AccountDisplayName: target.AccountDisplayName,
            CurrentGroupIds: receipt.Groups.Select(g => g.Id).ToArray(),
            Groups: liveGroups,
            Notice: notice);
    }

    /// <summary>Host R-96, Shiye R-24. Trusted UI only. Executes confirmed <c>PUT /open/v1/works/{work}/groups</c>.</summary>
    public async Task<PublishActionResult> ExecuteChangeGroupsAsync(
        PublishGroupsExecuteInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable || !PrivateDirectory(directory)) throw new HostError("READ_ONLY");
        if (input == null || string.IsNullOrWhiteSpace(input.TicketId) || input.Groups is not { Length: > 0 })
            throw new HostError("BAD_INPUT", 400);
        storage?.Require(StorageWork.Change);

        PendingPublishTicket ticket;
        long[] normalizedGroups;
        PublishReceiptGroup[] resolvedGroupObjs;

        lock (publishGate)
        {
            if (!pendingPublishTickets.TryGetValue(input.TicketId, out var found) ||
                found.Action != ExternalPublishAction.ChangeGroups ||
                found.Machine.Ticket is not { State: ExternalPublishTicketState.Pending })
                throw new HostError("PUBLISH_CONSUMED", 409);

            var availMap = found.AvailableGroups.ToDictionary(g => g.Id, g => g.Name);
            var dedup = new List<long>();
            var seen = new HashSet<long>();
            foreach (var gid in input.Groups)
            {
                if (!availMap.ContainsKey(gid)) throw new HostError("BAD_INPUT", 400);
                if (seen.Add(gid)) dedup.Add(gid);
            }
            normalizedGroups = dedup.ToArray();
            resolvedGroupObjs = normalizedGroups.Select(id => new PublishReceiptGroup(id, availMap[id])).ToArray();

            var binding = found.PolicyBinding with { Groups = normalizedGroups };
            var rebound = found.Machine with { Ticket = found.Machine.Ticket with { Binding = binding } };
            var (afterConf, _) = ExternalPublishPolicy.Step(rebound, new ExternalPublishEvent.ConfirmDialog(true, found.PolicyDigestId));
            var (afterEx, exOut) = ExternalPublishPolicy.Step(
                afterConf,
                new ExternalPublishEvent.ExecuteStep1(
                    ExternalPublishChannel.TrustedPublishUi,
                    PreflightOk: true,
                    AppActive: true,
                    AccountReady: true,
                    LiveDigest: found.PolicyDigestId,
                    SendBinding: binding));
            found.Machine = afterEx;
            pendingPublishTickets.Remove(input.TicketId);
            if (!exOut.Wire.StartsWith("sent1:", StringComparison.Ordinal))
                throw new HostError("PUBLISH_CONSUMED", 409);
            ticket = found;
        }

        var target = TryResolveShiyeTypesetTarget(ticket.ManuscriptId, ticket.DestinationId, ticket.AccountSlotId, out _, out _);
        if (target == null || target.Generation != ticket.Generation) throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);

        var workId = ticket.ExistingWorkId!;
        var path = $"{PublishWorksBasePath}/{workId}/groups";
        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, path, "PUT");

        var bodyBytes = JsonSerializer.SerializeToUtf8Bytes(
            new DengxiaChangeGroupsRequest(normalizedGroups),
            CoreJsonContext.Strict.DengxiaChangeGroupsRequest);

        AppNetworkSendResult sent;
        try
        {
            sent = await SendPublishHttpAsync(
                target, authTriple, authConsent, path, "PUT", bodyBytes,
                requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
        }
        catch (AppNetworkTransportException err)
        {
            throw new HostError(err.Code, StatusForNetworkError(err.Code));
        }

        if (sent.Response.Status < 200 || sent.Response.Status >= 300)
            throw MapPublishHttpStatusError(sent.Response.Status);

        // Parse returned groups (fallback to resolvedGroupObjs).
        var returnedGroups = resolvedGroupObjs;
        try
        {
            using var doc = JsonDocument.Parse(sent.Response.Body);
            if (doc.RootElement.TryGetProperty("groups", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
            {
                var list = new List<PublishReceiptGroup>();
                foreach (var g in gArr.EnumerateArray())
                {
                    if (g.ValueKind == JsonValueKind.Object && g.TryGetProperty("id", out var gi) && gi.TryGetInt64(out var gid))
                        list.Add(new PublishReceiptGroup(gid, g.TryGetProperty("name", out var gn) && gn.ValueKind == JsonValueKind.String ? gn.GetString() ?? "" : ""));
                }
                if (list.Count > 0) returnedGroups = list.ToArray();
            }
        }
        catch (JsonException) { }

        var nowTs = NetworkClock.GetUtcNow().ToString("O");
        var updated = new StagedPublishReceiptWire(
            WorkId: workId,
            Version: ticket.ExistingVersion,
            RemoteVersionDigest: ticket.ExistingRemoteVersionDigest ?? "",
            ManuscriptDigest: ticket.ManuscriptDigest,
            State: ticket.ExistingState ?? "live",
            UnknownStage: null,
            Reason: null,
            Groups: returnedGroups,
            Url: ticket.ExistingUrl ?? $"/w/{workId}",
            DestinationOrigin: ticket.DestinationOrigin,
            PublishedAt: nowTs,
            UpdatedAt: nowTs);

        var saved = await SavePublishReceiptToWorkerAsync(
            target.AppKey, target.Generation, ticket.ManuscriptId,
            updated, clear: false, updateLastPublished: false, cancellationToken).ConfigureAwait(false);

        return new PublishActionResult(
            Ok: true,
            WorkId: workId,
            Version: ticket.ExistingVersion ?? 1,
            State: saved?.State ?? ticket.ExistingState ?? "live",
            Url: saved?.Url ?? $"/w/{workId}",
            Message: "分组已更新。",
            Receipt: saved!);
    }

    /// <summary>Host R-96, Shiye R-24. Trusted UI only. Prepares a withdraw/recall confirmation ticket
    /// with explicit warning「已经被读到的收不回。」.</summary>
    public async Task<PublishWithdrawPrepareView> PrepareWithdrawPublishAsync(
        PublishWithdrawPrepareInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable) throw new HostError("READ_ONLY");
        if (input == null || !ValidManuscriptId(input.ManuscriptId))
            throw new HostError("BAD_INPUT", 400);

        var target = TryResolveShiyeTypesetTarget(input.ManuscriptId, input.DestinationId, input.AccountSlotId, out _, out _);
        if (target == null) throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);

        lock (publishGate)
        {
            if (!publishLedgerReadable) throw new HostError("READ_ONLY");
            if (FindUnknownPublishLocked(target.AppKey, input.ManuscriptId) != null)
                throw new HostError("PUBLISH_OUTCOME_UNKNOWN", 409);
        }

        var digestReq = JsonSerializer.SerializeToElement(
            new ManuscriptPublishDigestInput(input.ManuscriptId),
            CoreJsonContext.Strict.ManuscriptPublishDigestInput);
        var digestReply = await CallHostWorkerAsync(
            target.AppKey, target.Generation, "manuscriptPublishDigest", digestReq, cancellationToken)
            .ConfigureAwait(false);
        if (digestReply.TryGetProperty("refused", out var dRef) && dRef.ValueKind == JsonValueKind.String)
            throw new HostError("NOT_FOUND", 404);

        var title = digestReply.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String ? tEl.GetString() ?? "" : "";
        var receipt = digestReply.TryGetProperty("publishReceipt", out var prEl) && prEl.ValueKind == JsonValueKind.Object
            ? ParsePublishReceiptView(prEl) : null;
        if (receipt == null || string.IsNullOrEmpty(receipt.WorkId))
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "这份书稿尚未发布到灯下，不能撤回。");
        if (receipt.State is "withdrawn")
            throw new HostError("PUBLISH_PREFLIGHT_FAILED", 409, "这份书稿已经撤回。");

        var isRecall = receipt.State == "review";
        var ticketId = "wdr_" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var notice = target.Destination.ConfirmNotice ?? [];
        var noticeHash = HashNotice(notice);
        var pApp = StablePositiveId(target.AppKey);
        var pMs = StablePositiveId(input.ManuscriptId);
        var pDest = StablePositiveId(target.Destination.Id + "\0" + target.Destination.Origin);
        var pAcc = StablePositiveId(BuildAccountBindingKey(target.AccountSlot.Id, target.AccountSlot.Issuer, target.AccountSlot.ClientId, target.AccountSubject));
        var pDig = StablePositiveId(receipt.ManuscriptDigest);
        var pNotice = StablePositiveId(noticeHash);

        lock (publishGate)
        {
            var numId = nextNumericPublishTicketId++;
            var binding = new ExternalPublishBinding(pApp, pMs, pDest, pAcc, ExternalPublishAction.Withdraw, pDig, [], pNotice);
            var (openedState, _) = ExternalPublishPolicy.Step(
                new ExternalPublishMachineState(null, pDig),
                new ExternalPublishEvent.OpenDialog(numId, binding));

            pendingPublishTickets[ticketId] = new PendingPublishTicket
            {
                TicketId = ticketId,
                AppKey = target.AppKey,
                AppIdentity = target.AppIdentity,
                Generation = target.Generation,
                ManuscriptId = input.ManuscriptId,
                DestinationId = target.Destination.Id,
                DestinationOrigin = target.Destination.Origin,
                AccountSlotId = target.AccountSlot.Id,
                Issuer = target.AccountSlot.Issuer,
                ClientId = target.AccountSlot.ClientId,
                AccountSubject = target.AccountSubject ?? "",
                Action = ExternalPublishAction.Withdraw,
                ManuscriptDigest = receipt.ManuscriptDigest,
                NoticeHash = noticeHash,
                Notice = notice,
                AvailableGroups = receipt.Groups.Select(g => new PublishGroupOption(g.Id, g.Name)).ToArray(),
                Title = title,
                SafeTitle = SafeDengxiaBookTitle(title),
                Byline = "",
                Summary = "",
                Palette = "mo",
                ExistingWorkId = receipt.WorkId,
                ExistingVersion = receipt.Version ?? 1,
                ExistingRemoteVersionDigest = receipt.RemoteVersionDigest,
                ExistingState = receipt.State,
                ExistingUrl = receipt.Url,
                IsRecall = isRecall,
                Machine = openedState,
                PolicyBinding = binding,
                PolicyDigestId = pDig,
                PolicyNoticeHashId = pNotice,
                PolicyAppId = pApp,
                PolicyManuscriptId = pMs,
                PolicyDestId = pDest,
                PolicyAccountId = pAcc,
                NumericTicketId = numId
            };
        }

        return new PublishWithdrawPrepareView(
            TicketId: ticketId,
            ManuscriptId: input.ManuscriptId,
            Title: title,
            WorkId: receipt.WorkId,
            Version: receipt.Version ?? 1,
            Url: receipt.Url,
            State: receipt.State,
            DestinationOrigin: target.Destination.Origin,
            AccountDisplayName: target.AccountDisplayName,
            Warning: WithdrawWarningText,
            IsRecall: isRecall);
    }

    /// <summary>Host R-96, Shiye R-24. Trusted UI only. Executes confirmed withdraw (<c>POST /open/v1/works/{work}/withdraw</c>)
    /// or review recall (<c>POST /open/v1/works/{work}/versions/{n}/recall</c>).</summary>
    public async Task<PublishActionResult> ExecuteWithdrawPublishAsync(
        PublishWithdrawExecuteInput input,
        CancellationToken cancellationToken = default)
    {
        if (unavailable || !PrivateDirectory(directory)) throw new HostError("READ_ONLY");
        if (input == null || string.IsNullOrWhiteSpace(input.TicketId))
            throw new HostError("BAD_INPUT", 400);
        if (!input.Confirmed)
            throw new HostError("CONFIRM_REQUIRED", 409);
        storage?.Require(StorageWork.Change);

        PendingPublishTicket ticket;
        lock (publishGate)
        {
            if (!pendingPublishTickets.TryGetValue(input.TicketId, out var found) ||
                found.Action != ExternalPublishAction.Withdraw ||
                found.Machine.Ticket is not { State: ExternalPublishTicketState.Pending })
                throw new HostError("PUBLISH_CONSUMED", 409);

            var (afterConf, _) = ExternalPublishPolicy.Step(found.Machine, new ExternalPublishEvent.ConfirmDialog(true, found.PolicyDigestId));
            var (afterEx, exOut) = ExternalPublishPolicy.Step(
                afterConf,
                new ExternalPublishEvent.ExecuteStep1(
                    ExternalPublishChannel.TrustedPublishUi,
                    PreflightOk: true,
                    AppActive: true,
                    AccountReady: true,
                    LiveDigest: found.PolicyDigestId,
                    SendBinding: found.PolicyBinding));
            found.Machine = afterEx;
            pendingPublishTickets.Remove(input.TicketId);
            if (!exOut.Wire.StartsWith("sent1:", StringComparison.Ordinal))
                throw new HostError("PUBLISH_CONSUMED", 409);
            ticket = found;
        }

        var target = TryResolveShiyeTypesetTarget(ticket.ManuscriptId, ticket.DestinationId, ticket.AccountSlotId, out _, out _);
        if (target == null || target.Generation != ticket.Generation) throw new HostError("NO_APP", 409);
        if (!target.AccountSignedIn) throw new HostError("ACCOUNT_SIGNIN_REQUIRED", 401);
        if (!target.AccountSlotConsented) throw new HostError("ACCOUNT_CONSENT_REQUIRED", 403);

        var workId = ticket.ExistingWorkId!;
        var verNum = ticket.ExistingVersion ?? 1;
        var path = ticket.IsRecall
            ? $"{PublishWorksBasePath}/{workId}/versions/{verNum}/recall"
            : $"{PublishWorksBasePath}/{workId}/withdraw";

        var (authTriple, authConsent) = RequireAuthenticatedSlot(
            target.AppKey, target.AppIdentity, target.KeyFingerprint, target.Lease.Accounts,
            target.AccountSlot.Id, target.Destination, path, "POST");

        AppNetworkSendResult sent;
        try
        {
            sent = await SendPublishHttpAsync(
                target, authTriple, authConsent, path, "POST", Encoding.UTF8.GetBytes("{}"),
                requireConfirmRule: true, cancellationToken).ConfigureAwait(false);
        }
        catch (AppNetworkTransportException err)
        {
            throw new HostError(err.Code, StatusForNetworkError(err.Code));
        }

        if (sent.Response.Status < 200 || sent.Response.Status >= 300)
            throw MapPublishHttpStatusError(sent.Response.Status);

        var nextState = ticket.IsRecall ? "ready" : "withdrawn";
        try
        {
            using var doc = JsonDocument.Parse(sent.Response.Body);
            if (doc.RootElement.TryGetProperty("state", out var stEl) && stEl.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(stEl.GetString()))
                nextState = stEl.GetString()!;
        }
        catch (JsonException) { }

        var nowTs = NetworkClock.GetUtcNow().ToString("O");
        var updated = new StagedPublishReceiptWire(
            WorkId: workId,
            Version: verNum,
            RemoteVersionDigest: ticket.ExistingRemoteVersionDigest ?? "",
            ManuscriptDigest: ticket.ManuscriptDigest,
            State: nextState,
            UnknownStage: null,
            Reason: null,
            Groups: ticket.AvailableGroups.Select(g => new PublishReceiptGroup(g.Id, g.Name)).ToArray(),
            Url: ticket.ExistingUrl ?? $"/w/{workId}",
            DestinationOrigin: ticket.DestinationOrigin,
            PublishedAt: "",
            UpdatedAt: nowTs);

        var saved = await SavePublishReceiptToWorkerAsync(
            target.AppKey, target.Generation, ticket.ManuscriptId,
            updated, clear: false, updateLastPublished: false, cancellationToken).ConfigureAwait(false);

        return new PublishActionResult(
            Ok: true,
            WorkId: workId,
            Version: verNum,
            State: nextState,
            Url: saved?.Url ?? $"/w/{workId}",
            Message: ticket.IsRecall ? "已撤回审核申请，退回待上架状态。" : "已从灯下撤回下架。",
            Receipt: saved!);
    }

    private static int CountUnicodeScalarValues(string text)
    {
        var count = 0;
        for (var i = 0; i < text.Length; i++)
        {
            if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
                i++;
            count++;
        }
        return count;
    }

    private static HostError MapPublishHttpStatusError(int status) => status switch
    {
        401 => new HostError("ACCOUNT_SIGNIN_REQUIRED", 401),
        403 => new HostError("ACCOUNT_CONSENT_REQUIRED", 403),
        413 => new HostError("PUBLISH_TOO_LARGE", 413),
        429 => new HostError("NETWORK_RATE_LIMITED", 429),
        _ => new HostError("PUBLISH_UPSTREAM_FAILED", 502)
    };
}

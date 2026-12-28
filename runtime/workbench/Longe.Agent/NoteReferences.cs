using System.Text.Json;
using Longe.Agent.Core.Ports;
using Longe.Agent.Ports;
using Longe.Agent.Core.References;

namespace Longe.Agent;

// M6 #229, D-92 §4, D-105. Bridges #228's unified longe:// pointer kernel with #136's single-book
// resource grants for longe://note/<bookId>/<noteId>.
// Never builds a second parser, never launches a closed pure-page provider, never persists card summaries
// in Journal, and always collapses unauthorized/revoked/stale/uninstalled refs to indistinguishable (MISSING).
internal sealed record NoteReferencesInput(string Session);

public sealed partial class AgentDesk
{
    // One immutable handoff per submission, never shared by session. No full text survives preload.
    private sealed record NoteProjection(string GrantId,
        IReadOnlyDictionary<string, (ReferenceAccessContext Context, ReferenceTargetObject Target)?> Cards);

    // R-7. The read-only resource interface carries no trusted classification label.
    private const SensitivityLevel NoteSensitivity = SensitivityLevel.Secret;

    private ReferenceRegistry EffectiveReferenceRegistry =>
        binding.ReferenceRegistry ?? ReferenceRegistry.WithNoteExtension;

    // Active single-book grant usable for @note: listing & longe://note/<bookId>/<noteId> live resolution.
    private (LiveResourceGrant? Grant, ExternalResourceProvider? Provider) ActiveNoteGrant(Conversation s)
    {
        if (s.Archived || s.ReadOnly || s.Incognito) return (null, null);
        var grant = LatestResourceGrant(s);
        if (grant == null || grant.Revoked || grant.Ledger.State != GrantState.Approved || Now >= grant.Meta.Until)
            return (null, null);
        if (grant.Meta.Executor != "longe" || s.Executor != "longe")
            return (null, null);
        var provider = LiveProviderFor(grant.Meta.AppIdentity, grant.Meta.AppKey);
        if (provider == null || !grant.Matches(provider) || (!provider.Usable && provider.StatusCode != "PROVIDER_STOPPED"))
            return (null, null);
        return (grant, provider);
    }

    private bool IsNoteGrantStillAllowed(string sessionId, string grantId, string bookId, string appIdentity, long appGeneration)
    {
        LiveResourceGrant? g;
        lock (resourceSync)
        {
            if (closed || !resourceGrants.TryGetValue(sessionId, out var list)) return false;
            g = list.LastOrDefault(x => x.Meta.GrantId == grantId);
            if (g == null || g.Revoked || g.Ledger.State != GrantState.Approved || Now >= g.Meta.Until) return false;
            if (g.Meta.ResourceId != bookId || g.Meta.AppIdentity != appIdentity || g.Meta.AppGeneration != appGeneration)
                return false;
        }
        var p = LiveProviderFor(appIdentity, g.Meta.AppKey);
        return g.Matches(p) && p?.Usable == true;
    }

    private static string ClipCardSummary(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var single = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        var runes = single.EnumerateRunes().Take(ReferencePolicy.MaxCardChars - 80).ToArray();
        return string.Concat(runes.Select(r => r.ToString()));
    }

    /// <summary>Untrusted workbench @note: picker (S-7, S-8, R-8).
    /// Lists ONLY items inside the single authorized book A; never enumerates containers or leaks book B.</summary>
    public async Task<object> NoteReferencesAsync(JsonElement input, CancellationToken token)
    {
        var response = await ListNoteReferencesAsync(input.Input<NoteReferencesInput>(), token).ConfigureAwait(false);
        return JsonSerializer.SerializeToElement(response, AgentJsonContext.Strict.NoteList);
    }

    private async Task<NoteList> ListNoteReferencesAsync(NoteReferencesInput req, CancellationToken token)
    {
        LiveResourceGrant? grant;
        ExternalResourceProvider? provider;
        IExternalResourceBridge? bridge;
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            var s = log.Read(req.Session);
            bridge = binding.ExternalResources;
            (grant, provider) = ActiveNoteGrant(s);
        }
        if (bridge == null || grant == null || provider == null)
            return new NoteList("missing",null,null,null,null,[]);
        var bookId = grant.Meta.ResourceId;
        if (!provider.Usable)
            return provider.StatusCode == "PROVIDER_STOPPED"
                ? new NoteList("PROVIDER_STOPPED",provider.AppKey,provider.AppName,bookId,grant.Meta.ResourceLabel,[],provider.HasWorker)
                : new NoteList("missing",null,null,null,null,[]);

        var grantId = grant.Meta.GrantId;
        var appIdentity = grant.Meta.AppIdentity;
        var appGen = grant.Meta.AppGeneration;
        Func<bool> stillAllowed = () => IsNoteGrantStillAllowed(req.Session, grantId, bookId, appIdentity, appGen);
        ExternalResourceListResult listed;
        try
        {
            listed = await bridge.ListItemsAsync(provider.AppKey, appGen, bookId, stillAllowed, token)
                .ConfigureAwait(false);
        }
        catch (DeskError err) when (err.Code == "PROVIDER_STOPPED")
        {
            lock (sync)
            {
                var (current, live) = ActiveNoteGrant(log.Read(req.Session));
                if (current?.Meta.GrantId != grantId || live?.StatusCode != "PROVIDER_STOPPED")
                    return new NoteList("missing",null,null,null,null,[]);
            }
            return new NoteList("PROVIDER_STOPPED",provider.AppKey,provider.AppName,bookId,grant.Meta.ResourceLabel,[],provider.HasWorker);
        }
        catch (DeskError)
        {
            return new NoteList("missing",null,null,null,null,[]);
        }
        token.ThrowIfCancellationRequested();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (!stillAllowed() || listed.Container?.Id != bookId || listed.Items == null ||
            listed.Items.Any(item => item == null || !ResourceGrantTools.ValidResourceId(item.Id) || !seen.Add(item.Id)))
            return new NoteList("missing",null,null,null,null,[]);

        return new NoteList("ok",provider.AppKey,provider.AppName,listed.Container.Id,listed.Container.Name,
            listed.Items.Select(item=>new NoteSummary(item.Id,item.Title,$"longe://note/{listed.Container.Id}/{item.Id}")).ToArray());
    }

    private async Task<(ReferenceAccessContext Context, ReferenceTargetObject Target)?> ResolveOneNoteAsync(
        Conversation s,
        ParsedReference reference,
        SensitivityLevel modelMaxSens,
        CancellationToken token)
    {
        var missingCtx = new ReferenceAccessContext(
            s.Workspace, s.Id, s.Incognito, modelMaxSens, s.ReferenceWatermark,
            HasResourceGrant: false, Wiring: WiringAuthState.Revoked,
            ProviderRun: ProviderRunState.Running, IsPageOnlyProvider: true);
        var missingTarget = new ReferenceTargetObject(false, "note", s.Workspace, s.Id, false, SensitivityLevel.Public);

        if (reference.Kind != "note" || !reference.IsItemAddress || string.IsNullOrEmpty(reference.ItemId) ||
            !ResourceGrantTools.TrySplitItemRange(reference.ItemId, out var resolvedItemId, out var rangeStart, out var rangeEnd) ||
            !SensitivityPolicy.AllowsEgress(NoteSensitivity, modelMaxSens))
            return (missingCtx, missingTarget);

        IExternalResourceBridge? bridge;
        LiveResourceGrant? grant;
        ExternalResourceProvider? provider;
        lock (sync)
        {
            bridge = binding.ExternalResources;
            (grant, provider) = ActiveNoteGrant(s);
        }
        // Strictly reject unauthorized bookId, revoked grant, stale gen, or missing wiring with indistinguishable (MISSING)
        // regardless of whether Shiye pure page is open or closed.
        if (bridge == null || grant == null || provider == null || grant.Meta.ResourceId != reference.Id)
            return (missingCtx, missingTarget);

        var activeCtx = new ReferenceAccessContext(
            s.Workspace, s.Id, s.Incognito, modelMaxSens, s.ReferenceWatermark,
            HasResourceGrant: true, Wiring: WiringAuthState.Active,
            ProviderRun: provider.Usable
                ? ProviderRunState.Running
                : (provider.HasWorker ? ProviderRunState.WorkerDown : ProviderRunState.PageClosed),
            IsPageOnlyProvider: !provider.HasWorker);

        if (!provider.Usable)
        {
            var stoppedTarget = new ReferenceTargetObject(
                Exists: true, Kind: "note", TargetProject: s.Workspace, TargetSession: s.Id,
                TargetIncognito: false, Sensitivity: NoteSensitivity,
                Title: grant.Meta.ResourceLabel, Summary: "");
            return (activeCtx, stoppedTarget);
        }

        var grantId = grant.Meta.GrantId;
        var bookId = grant.Meta.ResourceId;
        var appIdentity = grant.Meta.AppIdentity;
        var appGen = grant.Meta.AppGeneration;
        Func<bool> stillAllowed = () => IsNoteGrantStillAllowed(s.Id, grantId, bookId, appIdentity, appGen);
        ExternalResourceItemResult fetched;
        try
        {
            fetched = rangeStart is not null || rangeEnd is not null
                ? await bridge.ReadItemAsync(provider.AppKey, appGen, bookId, resolvedItemId, rangeStart, rangeEnd, stillAllowed, token)
                    .ConfigureAwait(false)
                : await bridge.ReadItemAsync(provider.AppKey, appGen, bookId, resolvedItemId, stillAllowed, token)
                    .ConfigureAwait(false);
        }
        catch (DeskError err) when (err.Code == "PROVIDER_STOPPED")
        {
            lock (sync)
            {
                var (current, live) = ActiveNoteGrant(log.Read(s.Id));
                if (current?.Meta.GrantId != grantId || live?.StatusCode != "PROVIDER_STOPPED")
                    return (missingCtx, missingTarget);
            }
            var stoppedCtx = activeCtx with { ProviderRun = provider.HasWorker ? ProviderRunState.WorkerDown : ProviderRunState.PageClosed };
            var stoppedTarget = new ReferenceTargetObject(
                Exists: true, Kind: "note", TargetProject: s.Workspace, TargetSession: s.Id,
                TargetIncognito: false, Sensitivity: NoteSensitivity,
                Title: grant.Meta.ResourceLabel, Summary: "");
            return (stoppedCtx, stoppedTarget);
        }
        catch (DeskError)
        {
            return (missingCtx, missingTarget);
        }
        // Re-check revocation/generation post-await so late results never leak.
        token.ThrowIfCancellationRequested();
        if (!stillAllowed() || fetched.Container?.Id != bookId || fetched.Item?.Id != resolvedItemId)
            return (missingCtx, missingTarget);

        var bodyText = fetched.Item.Body ?? "";
        if (rangeStart is null && rangeEnd is null && (fetched.NextStart is not null || fetched.Item.Truncated))
        {
            var total = fetched.TotalLength ?? bodyText.Length;
            bodyText += $"\n\n[正文过长已截断，原文共 {total} 字；可使用 read_resource_item 分段继续读取]";
        }
        var summary = ClipCardSummary(fetched.Item.Body);
        var fullTitle = $"{fetched.Container.Name} / {fetched.Item.Title}";
        var target = new ReferenceTargetObject(
            Exists: true, Kind: "note", TargetProject: s.Workspace, TargetSession: s.Id,
            TargetIncognito: false, Sensitivity: NoteSensitivity,
            Title: fullTitle, Summary: summary,
            NextStepHint: "需要完整正文时请通过 Host 结构化只读 resolve 通道或分段读取按需获取。",
            Fields: new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["bookId"] = fetched.Container.Id,
                ["bookName"] = fetched.Container.Name,
                ["noteId"] = fetched.Item.Id,
                ["noteTitle"] = fetched.Item.Title,
                ["digest"] = fetched.Digest ?? "",
                ["content"] = bodyText
            });
        return (activeCtx, target);
    }

    /// <summary>Async structured read-only resolve endpoint for longe://note/&lt;bookId&gt;/&lt;noteId&gt; and built-in kinds.</summary>
    public async Task<ReferenceResolveResponse> ResolveReferenceAsync(JsonElement input, CancellationToken token)
    {
        var req = input.Input<ResolveReferenceInput>();
        var parsed = ReferenceParser.ParseUri(req.Uri, EffectiveReferenceRegistry);
        if (!parsed.Ok || parsed.Reference is not { } reference)
            return new("missing", ReferencePolicy.MissingPlaceholder);
        if (reference.Kind != "note")
        {
            lock (sync)
            {
                if (closed) throw new DeskError("DENIED");
                return (ReferenceResolveResponse)ResolveReference(req);
            }
        }
        var missing = new ReferenceResolveResponse("missing", ReferencePolicy.MissingPlaceholder);
        Conversation s;
        SensitivityLevel modelMax;
        string grantId;
        long seq;
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            if (!Wire.ValidId(req.Session)) return missing;
            try { s = log.Read(req.Session); }
            catch (DeskError) { return missing; }
            var (active, _) = ActiveNoteGrant(s);
            if (active == null || active.Meta.ResourceId != reference.Id) return missing;
            grantId = active.Meta.GrantId;
            seq = s.Seq;
            modelMax = ReferenceLimit(Resolve(s));
        }
        var resolved = await ResolveOneNoteAsync(s, reference, modelMax, token).ConfigureAwait(false);
        if (resolved is null) return missing;
        var answer = missing;
        await binding.AtBoundary(() =>
        {
            lock (sync)
            {
                if (closed) return;
                var current = log.Read(s.Id);
                var (grant, provider) = ActiveNoteGrant(current);
                if (grant == null || grant.Meta.GrantId != grantId || current.Seq != seq ||
                    ReferenceLimit(Resolve(current)) != modelMax) return;
                var response = ReferencePolicy.ToResponse(reference, resolved.Value.Context, resolved.Value.Target, req.Full);
                if (response.Status == "providerStopped" && provider?.StatusCode == "PROVIDER_STOPPED")
                    answer = response with
                    {
                        Hint = provider.HasWorker
                            ? "拾页后台程序暂不可用，请到应用管理检查或重试。请勿猜测内容。"
                            : "拾页未打开，请点击「打开」后再读取。请勿猜测内容。"
                    };
                if (response.Status != "card" || provider?.Usable != true) return;
                if (req.Full)
                {
                    if (resolved.Value.Target.Fields?.TryGetValue("content", out var body) != true) return;
                    lock (resourceSync)
                    {
                        if (grant.Revoked || grant.Ledger.State != GrantState.Approved) return;
                        grant.MarkConsumed(current.Seq);
                    }
                    response = response with { Content = body };
                }
                answer = response;
            }
        }, token).ConfigureAwait(false);
        return answer;
    }

    /// <summary>Fetch just the cards selected by the common display budgets before the final CAS.</summary>
    public async Task<object> SubmitWithReferencesAsync(JsonElement input, CancellationToken token)
    {
        var req = input.Input<Submission>();
        if (!DesktopOperationPolicy.TryMap("submit",false,out var actor,out var kind) ||
            !operationAuthorizer.IsAllowed(actor,kind)) throw new DeskError("DENIED");
        // Both providers may need to finish another call in this same application.
        // Do their I/O outside the slot, then re-enter this lease once for the final CAS.
        var wantsLibrary = req.Skill?.Library != null;
        var library = wantsLibrary ? await ReadLibraryAsync("submit",input).ConfigureAwait(false) : null;
        var notes = wantsLibrary && library == null ? null :
            await PrepareNotesAsync(req,token).ConfigureAwait(false);
        object? accepted = null;
        await binding.AtBoundary(() =>
        {
            token.ThrowIfCancellationRequested();
            accepted = InvokePrepared("submit",input,false,library,notes);
        },token).ConfigureAwait(false);
        return accepted ?? throw new DeskError("DENIED");
    }

    private async Task<NoteProjection?> PrepareNotesAsync(Submission req, CancellationToken token)
    {
        Conversation s;
        string[] uris;
        SensitivityLevel modelMax;
        string grantId;
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            s = log.Read(req.Session);
            var (grant, _) = ActiveNoteGrant(s);
            if (grant == null || !Wire.ValidId(req.Request) || string.IsNullOrEmpty(req.Text) || s.Requests.ContainsKey(req.Request) || req.Expected != s.Seq)
                return null;
            grantId = grant.Meta.GrantId;
            modelMax = ReferenceLimit(Resolve(s));
            var current = ReferenceContext.ExtractUris(req.Text, EffectiveReferenceRegistry)
                .Distinct(StringComparer.Ordinal).Take(ReferencePolicy.MaxCurrentTurnCards).ToArray();
            var prior = ReferenceContext.PriorTurnUris(s).Except(current, StringComparer.Ordinal)
                .Take(ReferencePolicy.MaxPriorTurnCards);
            uris = current.Concat(prior).Where(u => u.StartsWith("longe://note/", StringComparison.Ordinal)).ToArray();
            if (uris.Length == 0) return null;
        }
        var map = new Dictionary<string, (ReferenceAccessContext Context, ReferenceTargetObject Target)?>(StringComparer.Ordinal);
        foreach (var uri in uris)
        {
            token.ThrowIfCancellationRequested();
            var parsed = ReferenceParser.ParseUri(uri, EffectiveReferenceRegistry);
            if (!parsed.Ok || parsed.Reference is not { } reference) continue;
            var resolved = await ResolveOneNoteAsync(s, reference, modelMax, token).ConfigureAwait(false);
            if (resolved is { } pair) map[uri] = (pair.Context, pair.Target with { Fields = null });
        }
        return new NoteProjection(grantId,map);
    }

    private RenderedReferencesBlock BuildReferencesForTurn(Conversation s, string[] currentTurnUris,
        SensitivityLevel modelMaxSens, NoteProjection? notes)
    {
        (ReferenceAccessContext Context, ReferenceTargetObject Target)? Lookup(ParsedReference parsed)
        {
            if (parsed.Kind != "note") return binding.ReferenceResolver?.Invoke(parsed);
            if (notes == null || !notes.Cards.TryGetValue(parsed.Raw, out var lookup) || lookup is not { } card)
                return null;
            var (grant, provider) = ActiveNoteGrant(s);
            if (grant == null || provider == null || grant.Meta.GrantId != notes.GrantId ||
                grant.Meta.ResourceId != parsed.Id || !card.Context.HasResourceGrant) return null;
            if (provider.Usable != (card.Context.ProviderRun == ProviderRunState.Running)) return null;
            return card;
        }
        return ReferenceContext.BuildForTurn(s, currentTurnUris, modelMaxSens, Lookup, EffectiveReferenceRegistry);
    }
}

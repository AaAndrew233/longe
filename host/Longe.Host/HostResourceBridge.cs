using System.Text.Json;
using Longe.Agent;
using Longe.Core;

namespace Longe.Host;

// M6 #136, D-105, M15 #338. Adapts ApplicationCenter's trusted longe.resource.read@1 and longe.resource.write@1 wiring calls to Longe.Agent.
internal sealed class HostResourceBridge(ApplicationCenter center, string userKey, long userGeneration) : IExternalResourceBridge
{
    public IReadOnlyList<ExternalResourceProvider> ListProviders() =>
        center.ResourceProviders(userKey).Select(ProjectProvider).ToArray();

    public IReadOnlyList<ExternalResourceProvider> ListWriteProviders() =>
        center.ResourceWriteProviders(userKey).Select(ProjectProvider).ToArray();

    private static ExternalResourceProvider ProjectProvider(ResourceProviderInfo p) => new(
        p.AppKey, p.AppIdentity, p.AppName, p.Publisher, p.AppGeneration,
        p.ProviderDigest, p.InterfaceId, p.StatusCode, p.Usable, p.ProviderUp,
        p.HasWorker, p.IsBundled);

    private static string Text(JsonElement obj, string prop, string fallback = "") =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString() ?? fallback : fallback;

    private static int Int(JsonElement obj, string prop) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n)
            ? n : 0;

    private static bool Bool(JsonElement obj, string prop) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.True;

    private static ExternalResourceContainer? ParseContainer(JsonElement el)
    {
        if (el.ValueKind != JsonValueKind.Object) return null;
        var id = Text(el, "id");
        if (!ResourceGrantTools.ValidResourceId(id)) return null;
        return new ExternalResourceContainer(id, Text(el, "name", "未命名"), Math.Max(0, Int(el, "itemCount")), Text(el, "updatedAt"));
    }

    private static ExternalResourceItem? ParseItem(JsonElement el, bool includeBody)
    {
        if (el.ValueKind != JsonValueKind.Object) return null;
        var id = Text(el, "id");
        if (!ResourceGrantTools.ValidResourceId(id)) return null;
        return new ExternalResourceItem(
            id,
            Text(el, "title", "无标题"),
            Text(el, "updatedAt"),
            Text(el, "digest"),
            includeBody ? Text(el, "body") : null,
            includeBody ? Text(el, "excerpt") : null,
            Bool(el, "truncated"),
            Text(el, "contentDigest", ""));
    }

    private async Task<JsonElement> CallAsync(string providerKey, long expectedGeneration, string operation,
        object input, Func<bool>? stillAllowed, CancellationToken token)
    {
        var current = center.ResourceProviders(userKey).FirstOrDefault(p => p.AppKey == providerKey)
            ?? throw new DeskError("WIRING_MISSING");
        if (current.AppGeneration != expectedGeneration) throw new DeskError("STALE");
        try
        {
            var payload = JsonSerializer.SerializeToElement(input, HostJsonContext.ResolveStrict(input.GetType()));
            return await center.CallResourceWiringAsync(userKey, userGeneration, providerKey, operation,
                payload, stillAllowed, token).ConfigureAwait(false);
        }
        catch (HostError err) { throw new DeskError(err.Code); }
    }

    private async Task<JsonElement> CallWriteAsync(string providerKey, long expectedGeneration, string operation,
        object input, Func<bool>? stillAllowed, CancellationToken token)
    {
        var current = center.ResourceWriteProviders(userKey).FirstOrDefault(p => p.AppKey == providerKey)
            ?? throw new DeskError("WIRING_MISSING");
        if (current.AppGeneration != expectedGeneration) throw new DeskError("STALE");
        try
        {
            var payload = JsonSerializer.SerializeToElement(input, HostJsonContext.ResolveStrict(input.GetType()));
            return await center.CallResourceWriteWiringAsync(userKey, userGeneration, providerKey, operation,
                payload, stillAllowed, token).ConfigureAwait(false);
        }
        catch (HostError err) { throw new DeskError(err.Code); }
    }

    public async Task<ExternalResourceContainer[]> ListContainersAsync(
        string providerKey, long expectedGeneration, Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallAsync(providerKey, expectedGeneration, "listContainers", new ResourceListInput(), stillAllowed, token).ConfigureAwait(false);
        if (raw.ValueKind != JsonValueKind.Object || !raw.TryGetProperty("containers", out var arr) || arr.ValueKind != JsonValueKind.Array)
            return [];
        return arr.EnumerateArray().Select(ParseContainer).OfType<ExternalResourceContainer>().ToArray();
    }

    public async Task<ExternalResourceListResult> ListItemsAsync(
        string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallAsync(providerKey, expectedGeneration, "listItems", new ResourceContainerInput(containerId), stillAllowed, token).ConfigureAwait(false);
        var container = raw.TryGetProperty("container", out var c) ? ParseContainer(c) : null;
        var items = raw.TryGetProperty("items", out var arr) && arr.ValueKind == JsonValueKind.Array
            ? arr.EnumerateArray().Select(el => ParseItem(el, false)).OfType<ExternalResourceItem>().ToArray()
            : [];
        return new ExternalResourceListResult(container, items);
    }

    public async Task<ExternalResourceReadResult> ReadContainerAsync(
        string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallAsync(providerKey, expectedGeneration, "readContainer", new ResourceContainerInput(containerId), stillAllowed, token).ConfigureAwait(false);
        var container = raw.TryGetProperty("container", out var c) ? ParseContainer(c) : null;
        var items = raw.TryGetProperty("items", out var arr) && arr.ValueKind == JsonValueKind.Array
            ? arr.EnumerateArray().Select(el => ParseItem(el, true)).OfType<ExternalResourceItem>().ToArray()
            : [];
        return new ExternalResourceReadResult(container, items, Text(raw, "digest"));
    }

    public async Task<ExternalResourceItemResult> ReadItemAsync(
        string providerKey, long expectedGeneration, string containerId, string itemId, Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallAsync(providerKey, expectedGeneration, "readItem", new ResourceItemInput(containerId, itemId), stillAllowed, token).ConfigureAwait(false);
        var container = raw.TryGetProperty("container", out var c) ? ParseContainer(c) : null;
        var item = raw.TryGetProperty("item", out var i) ? ParseItem(i, true) : null;
        return new ExternalResourceItemResult(container, item, Text(raw, "digest"));
    }

    public async Task<ExternalResourceWriteProposeResult> ProposeWriteAsync(
        string providerKey, long expectedGeneration, string containerId, string itemId, string mode,
        string expectedDigest, string title, string proposedDigest, int proposedBytes,
        Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallWriteAsync(providerKey, expectedGeneration, "propose",
            new ResourceWriteProposeInput(containerId, itemId, mode, expectedDigest, title, proposedDigest, proposedBytes),
            stillAllowed, token).ConfigureAwait(false);
        var container = raw.TryGetProperty("container", out var c) ? ParseContainer(c) : null;
        var item = raw.TryGetProperty("item", out var i) ? ParseItem(i, false) : null;
        return new ExternalResourceWriteProposeResult(
            Bool(raw, "ok"), Text(raw, "code", "PROVIDER_FAILED"), container, item,
            Text(raw, "currentDigest"), Text(raw, "detail", ""));
    }

    public async Task<ExternalResourceWriteApplyResult> ApplyWriteAsync(
        string providerKey, long expectedGeneration, string containerId, string itemId, string mode,
        string expectedDigest, string proposedDigest, string receiptId, string title, string body,
        Func<bool>? stillAllowed, CancellationToken token)
    {
        var raw = await CallWriteAsync(providerKey, expectedGeneration, "apply",
            new ResourceWriteApplyInput(containerId, itemId, mode, expectedDigest, proposedDigest, receiptId, title, body),
            stillAllowed, token).ConfigureAwait(false);
        var container = raw.TryGetProperty("container", out var c) ? ParseContainer(c) : null;
        var item = raw.TryGetProperty("item", out var i) ? ParseItem(i, false) : null;
        return new ExternalResourceWriteApplyResult(
            Bool(raw, "ok"), Text(raw, "code", "PROVIDER_FAILED"), container, item,
            Text(raw, "previousDigest"), Text(raw, "newDigest"), Text(raw, "contentDigest"), Text(raw, "detail", ""));
    }
}

internal sealed record ResourceListInput;
internal sealed record ResourceContainerInput(string ContainerId);
internal sealed record ResourceItemInput(string ContainerId, string ItemId);
internal sealed record ResourceWriteProposeInput(
    string ContainerId, string ItemId, string Mode, string ExpectedDigest,
    string Title, string ProposedDigest, int ProposedBytes);
internal sealed record ResourceWriteApplyInput(
    string ContainerId, string ItemId, string Mode, string ExpectedDigest,
    string ProposedDigest, string ReceiptId, string Title, string Body);

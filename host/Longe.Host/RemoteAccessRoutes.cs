using Longe.Core;

namespace Longe.Host;

internal sealed record RemoteEnabledInput(bool Enabled, bool Confirmed, string? RelayUrl = null);
internal sealed record RemotePairInput(string? RelayUrl = null);
internal sealed record RemoteConfirmCardInput(string TargetVersion, string PayloadHash);

/// <summary>
/// R-73..R-76 (D-104, #247). Local owner trusted routes for personal desktop remote access.
/// Every mutating endpoint requires X-Longe-Client: ui behind LocalServer's loopback/origin/bearer gate;
/// lg and RemoteTunnel callers are always rejected with 403.
/// </summary>
internal static class RemoteAccessRoutes
{
    internal static void Map(WebApplication app, RemoteAccessStore store, RemoteTunnelService tunnel)
    {
        static void TrustedUi(HttpRequest request)
        {
            if (request.Headers["X-Longe-Client"] != "ui")
                throw new HostError("DENIED", 403);
        }

        object BuildStatus()
        {
            var state = store.Read();
            return new
            {
                enabled = state.Enabled,
                relayUrl = state.RelayUrl,
                banner = RemoteAccessPolicy.RestrictedBanner,
                accessMode = "ask",
                emergencyGeneration = state.EmergencyGeneration,
                devices = state.Devices,
                activeSessions = tunnel.ActiveSessions(),
                pendingPairingId = tunnel.PendingId(),
                pendingCards = store.PendingCards()
            };
        }

        app.MapGet("/api/remote", (HttpRequest request) =>
        {
            TrustedUi(request);
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/enabled", async (RemoteEnabledInput input, HttpRequest request) =>
        {
            TrustedUi(request);
            if (!input.Confirmed) throw new HostError("DENIED", 403);
            if (!input.Enabled)
            {
                await tunnel.EmergencyDisconnectAsync();
                return Results.Json(BuildStatus());
            }
            tunnel.Enable(input.RelayUrl);
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/pair", async (RemotePairInput? input, HttpRequest request) =>
        {
            TrustedUi(request);
            var ticket = await tunnel.CreatePairingAsync(input?.RelayUrl, request.HttpContext.RequestAborted);
            return Results.Json(new
            {
                ticket,
                banner = RemoteAccessPolicy.RestrictedBanner
            });
        });

        app.MapPost("/api/remote/devices/{deviceId}/revoke", async (string deviceId, HttpRequest request) =>
        {
            TrustedUi(request);
            await tunnel.RevokeDeviceAsync(deviceId);
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/emergency-disconnect", async (HttpRequest request) =>
        {
            TrustedUi(request);
            await tunnel.EmergencyDisconnectAsync();
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/pair/{id}/cancel", (string id, HttpRequest request) =>
        {
            TrustedUi(request);
            tunnel.CancelPairing(id);
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/cards/{cardId}/reject", (string cardId, HttpRequest request) =>
        {
            TrustedUi(request);
            store.DismissCard(cardId);
            return Results.Json(BuildStatus());
        });

        app.MapPost("/api/remote/cards/{cardId}/confirm", (string cardId, RemoteConfirmCardInput input, HttpRequest request) =>
        {
            TrustedUi(request);
            var card = store.ConfirmCard(cardId, input.TargetVersion, input.PayloadHash)
                ?? throw new HostError("INVALID_CARD", 409);
            return Results.Json(new { card, banner = RemoteAccessPolicy.RestrictedBanner });
        });
    }
}

using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Longe.Agent;
using Longe.Core;
using Longe.Host;
using Longe.LocalStorage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Longe.Host.Tests;

// S-22 (#47) and S-28 (#46). Real LocalServer + M3Routes end-to-end checks enforcing UI client header
// and loopback auth.
public sealed partial class CenterScenarios
{
    [Fact]
    public async Task M3Routes_RequireUiSessionAndRunPackageAndTransferRoundtrips()
    {
        var access = new LocalAccess(home, TimeProvider.System);
        await using var app = LocalServer.Create(access, 0);
        M3Routes.Map(app, home);
        await app.StartAsync();
        var url = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        using var client = new HttpClient { BaseAddress = new Uri(url) };
        var ticket = access.Issue()!;
        var ws = Path.Combine(home, "ws-p");
        try
        {
            Directory.CreateDirectory(Path.Combine(ws, "semantics"));
            File.WriteAllText(Path.Combine(ws, "semantics", "rules.md"), "# 规则 P\n\n主动卸载后不自动装回。\n", new UTF8Encoding(false));

            // Unauthenticated request rejected.
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/m3/packages")).StatusCode);

            using var sessionReq = new HttpRequestMessage(HttpMethod.Post, "/api/session")
            {
                Content = JsonContent.Create(new { ticket })
            };
            sessionReq.Headers.Add("X-Longe-Client", "ui");
            sessionReq.Headers.Add("Origin", url);
            using var sessionRes = await client.SendAsync(sessionReq);
            Assert.Equal(HttpStatusCode.OK, sessionRes.StatusCode);
            var token = (await sessionRes.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
            client.DefaultRequestHeaders.Authorization = new("Bearer", token);
            client.DefaultRequestHeaders.Add("X-Longe-Client", "ui");
            client.DefaultRequestHeaders.Add("Origin", url);
            var pkg = await client.GetFromJsonAsync<JsonElement>("/api/m3/packages");
            Assert.Equal("0.2.0", pkg.GetProperty("activeSkill").GetProperty("version").GetString());
            Assert.Equal("1.0.0", pkg.GetProperty("activeTutorial").GetProperty("version").GetString());

            // Fetch valid sample tutorial and apply without restart.
            var tutResp = await client.PostAsJsonAsync("/api/m3/packages/sample", new { kind = "tutorial", scenario = "valid" });
            Assert.Equal(HttpStatusCode.OK, tutResp.StatusCode);
            var tutCand = await tutResp.Content.ReadFromJsonAsync<JsonElement>();
            var applyResp = await client.PostAsJsonAsync("/api/m3/packages/tutorial/apply", new
            {
                candidate = tutCand,
                userAccepted = true
            });
            Assert.Equal(HttpStatusCode.OK, applyResp.StatusCode);
            var applyBody = await applyResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("1.1.0", applyBody.GetProperty("activeVersion").GetString());

            // Run transfer preview -> approve single document.
            var previewResp = await client.PostAsJsonAsync("/api/m3/transfer/preview", new
            {
                workspaceRoot = ws,
                semanticPackage = "semantics",
                files = new[] { "semantics/rules.md" },
                candidates = new[]
                {
                    new { target = "semantics/rules.md", content = "# 规则 P\n\n区分首次未装与主动卸载。\n" }
                },
                permissions = new { readLocal = true, sendToModel = false, writeFiles = true, runVerification = true }
            });
            Assert.Equal(HttpStatusCode.OK, previewResp.StatusCode);
            var preview = await previewResp.Content.ReadFromJsonAsync<JsonElement>();
            var c = preview.GetProperty("candidates")[0];
            var approveResp = await client.PostAsJsonAsync("/api/m3/transfer/approve", new
            {
                transferId = preview.GetProperty("transferId").GetString(),
                candidateIds = new[] { c.GetProperty("candidateId").GetString() },
                expectedBinding = c.GetProperty("binding").GetString(),
                expectedWorkspaceScope = preview.GetProperty("workspaceScope").GetString(),
                expectedTarget = c.GetProperty("target").GetString(),
                expectedBaseVersion = c.GetProperty("baseVersion").GetString(),
                expectedBeforeDigest = c.GetProperty("beforeDigest").GetString(),
                expectedAfterDigest = c.GetProperty("afterDigest").GetString(),
                writePermission = true
            });
            Assert.Equal(HttpStatusCode.OK, approveResp.StatusCode);
            var approved = await approveResp.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(1, approved.GetProperty("writeCount").GetInt32());
        }
        finally
        {
            await app.StopAsync();
        }
    }
}

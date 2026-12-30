using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Longe.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace Longe.Host.Tests;

/// <summary>M15-12 / M15-13 (#340), Host R-95..R-97, Shiye R-23..R-24.
/// Real <see cref="ApplicationCenter"/> + real bundled <c>Longe.Shiye.Worker</c> + real OAuth2+PKCE +
/// in-process Dengxia OpenWorks.cs mock server covering:
/// 1) Manifest <c>requiresConfirmation</c> hard-blocks ordinary <c>window.Longe.request</c> (all 4 write paths)
///    and upgrade weakening triggers <c>NETWORK_RECONFIRM</c>;
/// 2) Preflight requires current passed typeset and rejects &gt; 1 MiB without split (<c>PUBLISH_TOO_LARGE</c>);
/// 3) Edit-while-open invalidates confirmation (<c>PUBLISH_DRAFT_CHANGED</c>) with 0 outbound requests;
/// 4) One-time ticket consumption (<c>PUBLISH_CONSUMED</c>), M15-14 model provenance declaration,
///    idempotent republish (no duplicate version), local Shiye receipt + <c>notCurrent</c>, change groups &amp; withdraw;
/// 5) Network drop after submit &amp; after publish -> persisted <c>PUBLISH_OUTCOME_UNKNOWN</c> across restart,
///    0 auto-retries, read-only reconcile query-first recovery, and step-1-ok / step-2-http-error <c>publish_only</c>.</summary>
public sealed class ShiyePublishTests : IDisposable
{
    private readonly string home;
    private static readonly WorkerLimits Quick = new(TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(5), TimeSpan.FromSeconds(3));

    public ShiyePublishTests()
    {
        home = Path.Combine(Path.GetTempPath(), "longe-publish-host-" + Guid.NewGuid().ToString("N"));
        DevelopmentProfile.InitializeHost(home);
        DevelopmentProfile.Store(home, DeveloperModeRecord.File, new DeveloperModeRecord(true, []));
    }

    public void Dispose()
    {
        try { Directory.Delete(home, true); } catch { }
    }

    private sealed class MockOpenWorksServer : IAsyncDisposable
    {
        private readonly WebApplication app;
        public string Origin { get; private set; } = "";
        public int GroupsQueries { get; private set; }
        public int WorkQueries { get; private set; }
        public int CreateWorkCalls { get; private set; }
        public int CreateVersionCalls { get; private set; }
        public int UploadVolumeCalls { get; private set; }
        public int FinishCalls { get; private set; }
        public int PublishCalls { get; private set; }
        public int ChangeGroupsCalls { get; private set; }
        public int WithdrawCalls { get; private set; }
        public JsonElement? LastModelDecl { get; private set; }
        public bool DropAfterFinish { get; set; }
        public bool DropAfterCreate { get; set; }
        public bool DropAfterPublish { get; set; }
        public int? FailPublishStatus { get; set; }

        private readonly Dictionary<string, (string ClientId, string RedirectUri, string Challenge)> codes = new(StringComparer.Ordinal);
        private readonly HashSet<string> validTokens = new(StringComparer.Ordinal);
        private readonly List<(long Id, string Name, bool DirectLive)> groups =
        [
            (1, "研习组", true),
            (2, "公开书库", false)
        ];

        public sealed class WorkRecord
        {
            public required string Id { get; init; }
            public required string ClientKey { get; init; }
            public List<long> Groups { get; set; } = [];
            public int? LiveVersion { get; set; }
            public int? ReviewVersion { get; set; }
            public List<VersionRecord> Versions { get; } = [];
        }

        public sealed class VersionRecord
        {
            public int Version { get; init; }
            public required string Digest { get; init; }
            public required string Title { get; init; }
            public required string Byline { get; init; }
            public string State { get; set; } = "draft";
            public Dictionary<string, string> ManifestVols { get; } = new(StringComparer.Ordinal);
            public Dictionary<string, string> UploadedVols { get; } = new(StringComparer.Ordinal);
            public long[] AskedGroups { get; set; } = [];
        }

        public List<WorkRecord> Works { get; } = [];

        private MockOpenWorksServer(WebApplication app) => this.app = app;

        public static async Task<MockOpenWorksServer> StartAsync()
        {
            var builder = WebApplication.CreateSlimBuilder();
            builder.WebHost.UseKestrel(k => k.Listen(IPAddress.Loopback, 0));
            var app = builder.Build();
            var server = new MockOpenWorksServer(app);
            server.MapRoutes(app);
            await app.StartAsync();
            server.Origin = app.Urls.First().TrimEnd('/');
            return server;
        }

        private bool IsAuth(HttpRequest req)
        {
            var auth = req.Headers.Authorization.ToString();
            return auth.StartsWith("Bearer ", StringComparison.Ordinal) && validTokens.Contains(auth[7..]);
        }

        private static string ComputeDigest(JsonElement root)
        {
            var title = root.GetProperty("title").GetString() ?? "";
            var byline = root.GetProperty("byline").GetString() ?? "";
            var vols = root.GetProperty("volumes").EnumerateArray()
                .Select(v => $"{v.GetProperty("volume").GetString()}:{v.GetProperty("title").GetString()}:{v.GetProperty("digest").GetString()}")
                .ToArray();
            return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{title}|{byline}|{string.Join(",", vols)}")));
        }

        private void MapRoutes(WebApplication app)
        {
            const string canonicalIssuer = "https://id.xnoetic.com";

            app.MapGet("/.well-known/openid-configuration", () => Results.Json(new
            {
                issuer = canonicalIssuer,
                authorization_endpoint = canonicalIssuer + "/authorize",
                token_endpoint = canonicalIssuer + "/token",
                revocation_endpoint = canonicalIssuer + "/revoke",
                userinfo_endpoint = canonicalIssuer + "/userinfo"
            }));

            app.MapGet("/authorize", (HttpRequest req) =>
            {
                var code = "code_" + Guid.NewGuid().ToString("N");
                codes[code] = (req.Query["client_id"].ToString(), req.Query["redirect_uri"].ToString(), req.Query["code_challenge"].ToString());
                var r = req.Query["redirect_uri"].ToString();
                var sep = r.Contains('?') ? '&' : '?';
                return Results.Redirect($"{r}{sep}code={Uri.EscapeDataString(code)}&state={Uri.EscapeDataString(req.Query["state"].ToString())}");
            });

            app.MapPost("/token", async (HttpRequest req) =>
            {
                var form = await req.ReadFormAsync();
                if (form["grant_type"] == "authorization_code")
                {
                    var code = form["code"].ToString();
                    if (!codes.Remove(code, out var stored) ||
                        ApplicationCenter.ComputePkceS256Challenge(form["code_verifier"].ToString()) != stored.Challenge)
                        return Results.BadRequest(new { error = "invalid_grant" });
                    var at = "at_" + Guid.NewGuid().ToString("N");
                    var rt = "rt_" + Guid.NewGuid().ToString("N");
                    validTokens.Add(at);
                    return Results.Json(new
                    {
                        access_token = at,
                        refresh_token = rt,
                        token_type = "Bearer",
                        expires_in = 600,
                        scope = "openid offline_access dengxia:works",
                        sub = "pub-author-1",
                        name = "测试著者",
                        approved_resources = new[] { "https://dengxia.ai" }
                    });
                }
                if (form["grant_type"] == "refresh_token")
                {
                    var at = "at_" + Guid.NewGuid().ToString("N");
                    validTokens.Add(at);
                    return Results.Json(new
                    {
                        access_token = at,
                        token_type = "Bearer",
                        expires_in = 600,
                        scope = "dengxia:works",
                        sub = "pub-author-1",
                        name = "测试著者",
                        approved_resources = new[] { "https://dengxia.ai" }
                    });
                }
                return Results.BadRequest(new { error = "unsupported_grant_type" });
            });

            app.MapPost("/revoke", () => Results.Ok(new { ok = true }));

            app.MapGet("/open/v1/format", () => Results.Json(new
            {
                version = "fmt-pub-test-v1",
                markdown = "# 书稿格式说明",
                palettes = new[] { "xuan", "dai", "song", "zhe", "zhu", "mo" }
            }));

            app.MapPost("/open/v1/works/check", async (HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                using var doc = await JsonDocument.ParseAsync(req.Body);
                var root = doc.RootElement;
                var vol = root.GetProperty("volume").GetString() ?? "";
                var title = root.GetProperty("title").GetString() ?? "";
                var md = root.GetProperty("markdown").GetString() ?? "";
                var issues = new List<object>();
                if (md.Contains("**", StringComparison.Ordinal))
                    issues.Add(new { volume = vol, line = 1, code = "unsupported_syntax", message = "不能使用加粗", fix = "去掉 **" });
                return Results.Json(new
                {
                    ok = issues.Count == 0,
                    issues,
                    preview = new { volume = vol, title, script = "zh-Hans", page = 1, pages = 1, html = $"<p>{WebUtility.HtmlEncode(md)}</p>" }
                });
            });

            app.MapGet("/open/v1/works/groups", (HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                GroupsQueries++;
                return Results.Json(new { groups = groups.Select(g => new { id = g.Id, name = g.Name }).ToArray() });
            });

            app.MapGet("/open/v1/works", (HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                WorkQueries++;
                return Results.Json(new
                {
                    works = Works.Select(w =>
                    {
                        var latest = w.Versions[^1];
                        return new
                        {
                            id = w.Id,
                            url = "/w/" + w.Id,
                            clientKey = w.ClientKey,
                            title = latest.Title,
                            byline = latest.Byline,
                            liveVersion = w.LiveVersion,
                            reviewVersion = w.ReviewVersion,
                            latestVersion = latest.Version,
                            latestState = latest.State,
                            latestDigest = latest.Digest,
                            groups = w.Groups.Select(gid => new { id = gid, name = groups.First(x => x.Id == gid).Name }).ToArray()
                        };
                    }).ToArray()
                });
            });

            app.MapGet("/open/v1/works/{work}", (string work, HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                WorkQueries++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                if (w == null) return Results.NotFound();
                return Results.Json(new
                {
                    id = w.Id,
                    url = "/w/" + w.Id,
                    clientKey = w.ClientKey,
                    liveVersion = w.LiveVersion,
                    reviewVersion = w.ReviewVersion,
                    groups = w.Groups.Select(gid => new { id = gid, name = groups.First(x => x.Id == gid).Name }).ToArray(),
                    versions = w.Versions.Select(v => new
                    {
                        version = v.Version,
                        digest = v.Digest,
                        title = v.Title,
                        byline = v.Byline,
                        state = v.State,
                        askedGroups = v.AskedGroups
                    }).ToArray()
                });
            });

            app.MapPost("/open/v1/works", async (HttpContext ctx) =>
            {
                if (!IsAuth(ctx.Request)) { ctx.Response.StatusCode = 401; return; }
                CreateWorkCalls++;
                using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
                var root = doc.RootElement;
                if (root.TryGetProperty("model", out var mEl)) LastModelDecl = mEl.Clone();
                var ck = root.GetProperty("clientKey").GetString() ?? "";
                var digest = ComputeDigest(root);
                var existing = Works.FirstOrDefault(x => x.ClientKey == ck);
                if (existing != null)
                {
                    var v = existing.Versions.FirstOrDefault(x => x.Digest == digest) ?? existing.Versions[^1];
                    var miss = v.ManifestVols.Keys.Where(k => !v.UploadedVols.ContainsKey(k)).ToArray();
                    if (DropAfterCreate) { DropAfterCreate = false; ctx.Abort(); return; }
                    await ctx.Response.WriteAsJsonAsync(new { work = existing.Id, version = v.Version, digest = v.Digest, state = v.State, missing = miss, url = "/w/" + existing.Id });
                    return;
                }
                var wid = $"w{Works.Count + 1:D4}test";
                var ver = new VersionRecord
                {
                    Version = 1,
                    Digest = digest,
                    Title = root.GetProperty("title").GetString() ?? "",
                    Byline = root.GetProperty("byline").GetString() ?? ""
                };
                foreach (var v in root.GetProperty("volumes").EnumerateArray())
                    ver.ManifestVols[v.GetProperty("volume").GetString()!] = v.GetProperty("digest").GetString()!;
                var rec = new WorkRecord { Id = wid, ClientKey = ck };
                rec.Versions.Add(ver);
                Works.Add(rec);
                if (DropAfterCreate) { DropAfterCreate = false; ctx.Abort(); return; }
                ctx.Response.StatusCode = 201;
                await ctx.Response.WriteAsJsonAsync(new { work = wid, version = 1, digest, state = "draft", missing = ver.ManifestVols.Keys.ToArray(), url = "/w/" + wid });
            });

            app.MapPost("/open/v1/works/{work}/versions", async (string work, HttpContext ctx) =>
            {
                if (!IsAuth(ctx.Request)) { ctx.Response.StatusCode = 401; return; }
                CreateVersionCalls++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                if (w == null) { ctx.Response.StatusCode = 404; return; }
                using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
                var root = doc.RootElement;
                if (root.TryGetProperty("model", out var mEl)) LastModelDecl = mEl.Clone();
                var digest = ComputeDigest(root);
                var existing = w.Versions.FirstOrDefault(v => v.Digest == digest);
                if (existing != null)
                {
                    var miss = existing.ManifestVols.Keys.Where(k => !existing.UploadedVols.ContainsKey(k)).ToArray();
                    await ctx.Response.WriteAsJsonAsync(new { work = w.Id, version = existing.Version, digest = existing.Digest, state = existing.State, missing = miss, url = "/w/" + w.Id });
                    return;
                }
                var ver = new VersionRecord
                {
                    Version = w.Versions.Count + 1,
                    Digest = digest,
                    Title = root.GetProperty("title").GetString() ?? "",
                    Byline = root.GetProperty("byline").GetString() ?? ""
                };
                foreach (var v in root.GetProperty("volumes").EnumerateArray())
                    ver.ManifestVols[v.GetProperty("volume").GetString()!] = v.GetProperty("digest").GetString()!;
                w.Versions.Add(ver);
                ctx.Response.StatusCode = 201;
                await ctx.Response.WriteAsJsonAsync(new { work = w.Id, version = ver.Version, digest, state = "draft", missing = ver.ManifestVols.Keys.ToArray(), url = "/w/" + w.Id });
            });

            app.MapPut("/open/v1/works/{work}/versions/{verNum:int}/volumes/{slug}", async (string work, int verNum, string slug, HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                UploadVolumeCalls++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                var v = w?.Versions.FirstOrDefault(x => x.Version == verNum);
                if (v == null || !v.ManifestVols.TryGetValue(slug, out var expectedDigest)) return Results.NotFound();
                using var doc = await JsonDocument.ParseAsync(req.Body);
                var body = doc.RootElement.GetProperty("body").GetString() ?? "";
                var actual = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(body)));
                if (!string.Equals(actual, expectedDigest, StringComparison.Ordinal))
                    return Results.BadRequest(new { error = "digest_mismatch" });
                v.UploadedVols[slug] = body;
                return Results.Json(new { ok = true, work = w!.Id, version = v.Version, volume = slug, chars = body.Length, digest = actual });
            });

            app.MapPost("/open/v1/works/{work}/versions/{verNum:int}/finish", async (string work, int verNum, HttpContext ctx) =>
            {
                if (!IsAuth(ctx.Request)) { ctx.Response.StatusCode = 401; return; }
                FinishCalls++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                var v = w?.Versions.FirstOrDefault(x => x.Version == verNum);
                if (v == null) { ctx.Response.StatusCode = 404; return; }
                if (v.State == "draft") v.State = "ready";
                if (DropAfterFinish) { DropAfterFinish = false; ctx.Abort(); return; }
                await ctx.Response.WriteAsJsonAsync(new { work = w!.Id, version = v.Version, digest = v.Digest, state = v.State, chars = v.UploadedVols.Values.Sum(s => s.Length) });
            });

            app.MapPost("/open/v1/works/{work}/versions/{verNum:int}/publish", async (string work, int verNum, HttpContext ctx) =>
            {
                if (!IsAuth(ctx.Request)) { ctx.Response.StatusCode = 401; return; }
                PublishCalls++;
                if (FailPublishStatus is { } failStatus)
                {
                    FailPublishStatus = null;
                    ctx.Response.StatusCode = failStatus;
                    await ctx.Response.WriteAsJsonAsync(new { error = "publish_failed" });
                    return;
                }
                var w = Works.FirstOrDefault(x => x.Id == work);
                var v = w?.Versions.FirstOrDefault(x => x.Version == verNum);
                if (v == null) { ctx.Response.StatusCode = 404; return; }
                using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
                var root = doc.RootElement;
                if (!root.GetProperty("confirmOriginal").GetBoolean() || !root.GetProperty("confirmNoAdvice").GetBoolean())
                {
                    ctx.Response.StatusCode = 400;
                    return;
                }
                if (root.GetProperty("digest").GetString() != v.Digest)
                {
                    ctx.Response.StatusCode = 409;
                    return;
                }
                var chosen = root.GetProperty("groups").EnumerateArray().Select(x => x.GetInt64()).ToArray();
                var directLive = chosen.All(gid => groups.First(g => g.Id == gid).DirectLive);
                v.AskedGroups = chosen;
                v.State = directLive ? "live" : "review";
                if (directLive) { w!.LiveVersion = v.Version; w.Groups = [.. chosen]; }
                else w!.ReviewVersion = v.Version;
                if (DropAfterPublish) { DropAfterPublish = false; ctx.Abort(); return; }
                await ctx.Response.WriteAsJsonAsync(new { work = w.Id, version = v.Version, state = v.State, url = "/w/" + w.Id });
            });

            app.MapPut("/open/v1/works/{work}/groups", async (string work, HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                ChangeGroupsCalls++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                if (w == null) return Results.NotFound();
                using var doc = await JsonDocument.ParseAsync(req.Body);
                var chosen = doc.RootElement.GetProperty("groups").EnumerateArray().Select(x => x.GetInt64()).ToArray();
                w.Groups = [.. chosen];
                return Results.Json(new
                {
                    work = w.Id,
                    groups = chosen.Select(gid => new { id = gid, name = groups.First(g => g.Id == gid).Name }).ToArray()
                });
            });

            app.MapPost("/open/v1/works/{work}/withdraw", (string work, HttpRequest req) =>
            {
                if (!IsAuth(req)) return Results.Unauthorized();
                WithdrawCalls++;
                var w = Works.FirstOrDefault(x => x.Id == work);
                if (w == null) return Results.NotFound();
                var v = w.Versions[^1];
                v.State = "withdrawn";
                w.LiveVersion = null;
                w.ReviewVersion = null;
                return Results.Json(new { work = w.Id, version = v.Version, state = "withdrawn" });
            });
        }

        public ValueTask DisposeAsync() => app.DisposeAsync();
    }

    private sealed class AutoLoginBrowserLauncher : ISystemBrowserLauncher
    {
        public Task LaunchAsync(Uri authorizeUri, CancellationToken cancellationToken = default)
        {
            _ = Task.Run(async () =>
            {
                try
                {
                    using var handler = new HttpClientHandler { AllowAutoRedirect = true };
                    using var http = new HttpClient(handler);
                    http.DefaultRequestHeaders.ConnectionClose = true;
                    using var _ = await http.GetAsync(authorizeUri, CancellationToken.None).ConfigureAwait(false);
                }
                catch { }
            }, CancellationToken.None);
            return Task.CompletedTask;
        }
    }

    private static JsonElement Elem(object o) => JsonSerializer.SerializeToElement(o);

    private static async Task<string> InstallBundleAsync(ApplicationCenter center, SignedBundle bundle)
    {
        var preview = center.Inspect(bundle);
        var change = new Command(Guid.NewGuid().ToString("N"), preview.Action, preview.Revision, preview.Generation, preview.Digest);
        var trial = center.PrepareTrial(new Decision(preview.Key, change, bundle, preview.Seal));
        var receipt = await center.ApplyAsync(new Decision(preview.Key, change, bundle, preview.Seal, new TrialResult(trial.Stamp, true)));
        Assert.Equal("applied", receipt.Phase);
        return preview.Key;
    }

    private static async Task<(string WbKey, string ShiyeKey)> InstallBundledAsync(ApplicationCenter center, IApplicationServices services)
    {
        var byId = services.Included.ToDictionary(
            b => VerifiedPackage.Inspect(b.Bundle, b.PublicKey).Application!.PackageId,
            b => b.Bundle, StringComparer.Ordinal);
        return (await InstallBundleAsync(center, byId["ai.longe.workbench"]),
                await InstallBundleAsync(center, byId["ai.longe.shiye"]));
    }

    private async Task<ApplicationCenter> StartCenterAsync(
        BuiltinServices services,
        MockOpenWorksServer mock,
        InMemoryAccountSecretVault vault,
        Func<string, string, StagedTypesetFilePointer?>? publishStageOverride = null)
    {
        var runtime = new HostRuntime();
        await runtime.StartAsync();
        var center = new ApplicationCenter(home, runtime, services)
        {
            WorkerLimits = Quick,
            RestLimit = TimeSpan.FromSeconds(3),
            NetworkEgressPolicy = AppEgressPolicy.DirectOnly(),
            AccountSecretEntryFactory = vault.Open,
            AccountLoopbackListener = new KestrelOAuthLoopbackListener(),
            AccountBrowserLauncher = new AutoLoginBrowserLauncher(),
            DevOriginMap = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["https://dengxia.ai"] = mock.Origin,
                ["https://id.xnoetic.com"] = mock.Origin
            },
            PublishStageOverride = publishStageOverride
        };
        await center.StartAsync();
        await center.SetLoopbackOriginAsync(new LoopbackAllowlistChange(mock.Origin, true));
        return center;
    }

    private static async Task LoginShiyeAsync(ApplicationCenter center, string shiyeKey)
    {
        var started = await center.StartAccountConnectAsync(new AccountTargetRequest(shiyeKey, "xnoetic"));
        if (started.Phase == "pending" && started.LoginId != null)
        {
            var done = await center.WaitAccountLoginAsync(started.LoginId, TimeSpan.FromSeconds(30));
            Assert.Equal("completed", done.Phase);
        }
        else
        {
            Assert.Equal("completed", started.Phase);
        }
    }

    private static async Task<JsonElement> WorkerCallAsync(ApplicationCenter center, string shiyeKey, string op, object input)
    {
        var open = await center.OpenAsync(shiyeKey);
        var page = center.AttendWiring(shiyeKey, open.Generation, open.Token, _ => { });
        try { return await center.CallWorkerAsync(page, op, Elem(input)); }
        finally { center.LeaveWiring(page); }
    }

    private static async Task<(string MsId, string VolId, long Rev)> CreateManuscriptAsync(
        ApplicationCenter center,
        string wbKey,
        string shiyeKey,
        string title,
        string author,
        string text,
        bool includeModelParagraph = false)
    {
        var st = await WorkerCallAsync(center, shiyeKey, "state", new { from = 0 });
        var rev = st.GetProperty("revision").GetInt64();
        var created = await WorkerCallAsync(center, shiyeKey, "createManuscript", new
        {
            title,
            author,
            summary = "测试书稿简介",
            coverColor = "qingliu",
            revision = rev
        });
        rev = created.GetProperty("revision").GetInt64();
        var msId = created.GetProperty("manuscript").GetProperty("id").GetString()!;
        var msInfo = await WorkerCallAsync(center, shiyeKey, "manuscript", new { manuscriptId = msId, from = 0 });
        var volId = msInfo.GetProperty("volumes")[0].GetProperty("id").GetString()!;

        var chunk = JsonSerializer.Serialize(new { paragraphs = new[] { new { text, originOp = "new", userEdited = false } } });
        var saved = await WorkerCallAsync(center, shiyeKey, "saveVolume", new
        {
            manuscriptId = msId,
            volumeId = volId,
            title = "第一卷",
            chunk,
            offset = 0,
            total = chunk.Length,
            commit = true,
            revision = rev
        });
        rev = saved.GetProperty("revision").GetInt64();

        if (includeModelParagraph)
        {
            var state = center.State();
            var wbApp = state.Applications.Single(a => a.Key == wbKey);
            var shApp = state.Applications.Single(a => a.Key == shiyeKey);
            var wbRev = wbApp.Installation.Revision!.Value;
            var shRev = shApp.Installation.Revision!.Value;
            var wiring = center.WiringState();
            if (!wiring.Rows.Any(r => r.User.Key == wbKey && r.Provider?.Key == shiyeKey && r.Interface == Longe.Core.Admission.ResourceWriteInterface))
            {
                center.ConfirmWiring(new WiringChange(
                    wbKey, shiyeKey, Longe.Core.Admission.ResourceWriteInterface, wbRev, shRev));
            }
            var bridge = new HostResourceBridge(center, wbKey, wbApp.Installation.Generation!.Value);
            var volDigest = saved.GetProperty("volume").GetProperty("digest").GetString()!;
            var newBody = text + "\n\n模型润色补注段落。";
            var contentDigest = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("第一卷\0" + newBody)));
            var applied = await bridge.ApplyWriteAsync(
                shiyeKey, shApp.Installation.Generation!.Value, msId, volId, "update", volDigest, contentDigest,
                "rcpt_" + Guid.NewGuid().ToString("N")[..12], "第一卷", newBody, null, CancellationToken.None);
            Assert.True(applied.Ok, applied.Detail);
            var latest = await WorkerCallAsync(center, shiyeKey, "manuscript", new { manuscriptId = msId, from = 0 });
            rev = latest.GetProperty("revision").GetInt64();
        }

        return (msId, volId, rev);
    }

    [Fact]
    public async Task R95_OrdinaryRequestToConfirmRequiredPathsHardRefused_AndUpgradeWeakeningRequiresReconfirm()
    {
        await using var mock = await MockOpenWorksServer.StartAsync();
        var vault = new InMemoryAccountSecretVault();
        var services = new BuiltinServices(home);
        await using var center = await StartCenterAsync(services, mock, vault);
        var (_, shiyeKey) = await InstallBundledAsync(center, services);
        await LoginShiyeAsync(center, shiyeKey);
        var opened = await center.OpenAsync(shiyeKey);

        // 1. All 4 confirmation-required categories MUST be hard-refused via ordinary window.Longe.request with 0 outbound calls!
        var forbiddenCalls = new (string Path, string Method, string? Body)[]
        {
            ("/open/v1/works", "POST", "{}"),
            ("/open/v1/works/w0001test/versions/1/publish", "POST", "{}"),
            ("/open/v1/works/w0001test/groups", "PUT", "{\"groups\":[1]}"),
            ("/open/v1/works/w0001test/withdraw", "POST", "{}")
        };
        foreach (var (path, method, body) in forbiddenCalls)
        {
            var err = await Assert.ThrowsAsync<HostError>(() => center.ProxyNetworkRequestAsync(
                new AppNetworkRequest(shiyeKey, opened.Generation, opened.Token, "dengxia", path, Method: method, Body: body, Account: "xnoetic"),
                CancellationToken.None));
            Assert.Equal("NETWORK_CONFIRMATION_REQUIRED", err.Code);
        }
        Assert.Equal(0, mock.CreateWorkCalls);
        Assert.Equal(0, mock.PublishCalls);
        Assert.Equal(0, mock.ChangeGroupsCalls);
        Assert.Equal(0, mock.WithdrawCalls);

        // 2. GET /open/v1/works/groups is NOT marked requiresConfirmation and works over ordinary request.
        var okGroups = await center.ProxyNetworkRequestAsync(
            new AppNetworkRequest(shiyeKey, opened.Generation, opened.Token, "dengxia", "/open/v1/works/groups", Method: "GET", Account: "xnoetic"),
            CancellationToken.None);
        Assert.Equal(200, okGroups.Status);
        Assert.Equal(1, mock.GroupsQueries);

        // 3. Policy check: removing or weakening requiresConfirmation triggers widening / NETWORK_RECONFIRM (R-95, R-78).
        var guarded = new NetworkDestination(
            "dengxia", "https://dengxia.ai", ["/open/v1/works"], ["GET", "POST", "PUT"],
            [new ConfirmRule("/open/v1/works", ["POST", "PUT"])]);
        var weakened = new NetworkDestination(
            "dengxia", "https://dengxia.ai", ["/open/v1/works"], ["GET", "POST", "PUT"]);
        var widening = AppNetworkPolicy.ComputeWidening([guarded], [weakened]);
        Assert.NotNull(widening);
        Assert.NotNull(widening!.WeakenedConfirmations);
        Assert.Single(widening.WeakenedConfirmations!);
    }

    [Fact]
    public async Task R96_PreflightGate_OversizeReject_EditWhileOpen_OneTimeConsume_IdempotentRepublish_GroupsAndWithdraw()
    {
        await using var mock = await MockOpenWorksServer.StartAsync();
        var vault = new InMemoryAccountSecretVault();
        var services = new BuiltinServices(home);
        await using var center = await StartCenterAsync(services, mock, vault);
        var (wbKey, shiyeKey) = await InstallBundledAsync(center, services);
        var (msId, volId, rev) = await CreateManuscriptAsync(
            center, wbKey, shiyeKey, "松风札记", "青衣客", "这里先写一处**加粗**错误。", includeModelParagraph: true);

        // 1. Before login: PreflightPublishAsync returns NeedsLogin = true without touching network.
        var beforeLogin = await center.PreflightPublishAsync(new PublishPreflightInput(msId));
        Assert.False(beforeLogin.Ready);
        Assert.True(beforeLogin.NeedsLogin);
        Assert.Equal(0, mock.GroupsQueries);

        // 2. Login -> before typeset -> PUBLISH_PREFLIGHT_FAILED.
        await LoginShiyeAsync(center, shiyeKey);
        var noTypesetErr = await Assert.ThrowsAsync<HostError>(() => center.PreflightPublishAsync(new PublishPreflightInput(msId)));
        Assert.Equal("PUBLISH_PREFLIGHT_FAILED", noTypesetErr.Code);

        // 3. Typeset finds format error -> STILL PUBLISH_PREFLIGHT_FAILED.
        var badTs = await center.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0, confirmConsentFromTrustedUi: true);
        Assert.False(badTs.Ok);
        var failedTsErr = await Assert.ThrowsAsync<HostError>(() => center.PreflightPublishAsync(new PublishPreflightInput(msId)));
        Assert.Equal("PUBLISH_PREFLIGHT_FAILED", failedTsErr.Code);

        // 4. Fix volume, pass typeset -> preflight succeeds with live groups, verbatim notice & M15-14 model provenance!
        var curMs = await WorkerCallAsync(center, shiyeKey, "manuscript", new { manuscriptId = msId, from = 0 });
        rev = curMs.GetProperty("revision").GetInt64();
        var curVol = await WorkerCallAsync(center, shiyeKey, "volume", new { manuscriptId = msId, volumeId = volId, from = 0 });
        var paras = curVol.GetProperty("paragraphs").EnumerateArray().ToArray();
        var fixedParas = paras.Select((p, idx) => new
        {
            id = p.GetProperty("id").GetString(),
            text = idx == 0 ? "晨雾起于松岗，清泉落于石涧。" : p.GetProperty("text").GetString(),
            userEdited = idx == 0
        }).ToArray();
        var fixChunk = JsonSerializer.Serialize(new { paragraphs = fixedParas });
        var savedFix = await WorkerCallAsync(center, shiyeKey, "saveVolume", new
        {
            manuscriptId = msId,
            volumeId = volId,
            title = "第一卷",
            chunk = fixChunk,
            offset = 0,
            total = fixChunk.Length,
            commit = true,
            revision = rev
        });
        rev = savedFix.GetProperty("revision").GetInt64();

        var goodTs = await center.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0);
        Assert.True(goodTs.Ok);

        var preflight = await center.PreflightPublishAsync(new PublishPreflightInput(msId));
        Assert.True(preflight.Ready);
        Assert.NotNull(preflight.TicketId);
        Assert.Equal("松风札记", preflight.Title);
        Assert.Equal("青衣客", preflight.Byline);
        Assert.Equal(2, preflight.Groups.Length);
        Assert.Equal(2, preflight.Notice.Length);
        Assert.Equal(2, preflight.TotalParagraphs);
        Assert.Equal(1, preflight.ModelParagraphs);
        Assert.Equal(0.5, preflight.ModelRatio);

        // 5. Notice unchecked -> PUBLISH_NOTICE_REQUIRED (ticket stays pending, 0 writes).
        var noNoticeErr = await Assert.ThrowsAsync<HostError>(() =>
            center.ExecutePublishAsync(new PublishExecuteInput(preflight.TicketId!, [1], NoticeChecked: false)));
        Assert.Equal("PUBLISH_NOTICE_REQUIRED", noNoticeErr.Code);
        Assert.Equal(0, mock.CreateWorkCalls);

        // 6. Edit 1 character while confirmation dialog is open -> PUBLISH_DRAFT_CHANGED + ZERO outbound writes!
        var editedParas = fixedParas.Select((p, idx) => new
        {
            p.id,
            text = idx == 0 ? p.text + "又记一字。" : p.text,
            userEdited = idx == 0
        }).ToArray();
        var editChunk = JsonSerializer.Serialize(new { paragraphs = editedParas });
        var savedEdit = await WorkerCallAsync(center, shiyeKey, "saveVolume", new
        {
            manuscriptId = msId,
            volumeId = volId,
            title = "第一卷",
            chunk = editChunk,
            offset = 0,
            total = editChunk.Length,
            commit = true,
            revision = rev
        });
        rev = savedEdit.GetProperty("revision").GetInt64();

        var changedErr = await Assert.ThrowsAsync<HostError>(() =>
            center.ExecutePublishAsync(new PublishExecuteInput(preflight.TicketId!, [1], NoticeChecked: true)));
        Assert.Equal("PUBLISH_DRAFT_CHANGED", changedErr.Code);
        Assert.Equal(0, mock.CreateWorkCalls);
        // Ticket was invalidated, reusing it yields PUBLISH_CONSUMED.
        var invalidatedErr = await Assert.ThrowsAsync<HostError>(() =>
            center.ExecutePublishAsync(new PublishExecuteInput(preflight.TicketId!, [1], NoticeChecked: true)));
        Assert.Equal("PUBLISH_CONSUMED", invalidatedErr.Code);

        // 7. Re-typeset current edited draft -> fresh preflight -> execute publish succeeds!
        Assert.True((await center.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0)).Ok);
        var pre2 = await center.PreflightPublishAsync(new PublishPreflightInput(msId));
        var exec = await center.ExecutePublishAsync(new PublishExecuteInput(pre2.TicketId!, [1], NoticeChecked: true));
        Assert.True(exec.Ok);
        Assert.Equal("live", exec.State);
        Assert.Equal(1, exec.Version);
        Assert.NotNull(exec.WorkId);
        Assert.StartsWith("/w/", exec.Url);
        Assert.NotNull(exec.Receipt);
        Assert.False(exec.Receipt!.NotCurrent);
        Assert.Equal(1, mock.CreateWorkCalls);
        Assert.Equal(1, mock.PublishCalls);
        Assert.NotNull(mock.LastModelDecl);
        Assert.True(mock.LastModelDecl!.Value.GetProperty("used").GetBoolean());
        Assert.Equal(1, mock.LastModelDecl!.Value.GetProperty("modelParagraphs").GetInt32());

        // 8. Reusing consumed TicketId throws PUBLISH_CONSUMED (at most 1 submit per confirmation!).
        var reuseErr = await Assert.ThrowsAsync<HostError>(() =>
            center.ExecutePublishAsync(new PublishExecuteInput(pre2.TicketId!, [1], NoticeChecked: true)));
        Assert.Equal("PUBLISH_CONSUMED", reuseErr.Code);

        // 9. Republishing the EXACT SAME draft produces NO duplicate version on remote server!
        var pre3 = await center.PreflightPublishAsync(new PublishPreflightInput(msId));
        var exec3 = await center.ExecutePublishAsync(new PublishExecuteInput(pre3.TicketId!, [1], NoticeChecked: true));
        Assert.True(exec3.Ok);
        Assert.Equal(1, exec3.Version);
        Assert.Single(mock.Works);
        Assert.Single(mock.Works[0].Versions);

        // 10. Change groups & withdraw both go through dedicated confirmation tickets and update receipt!
        var grpPrep = await center.PrepareChangeGroupsAsync(new PublishGroupsPrepareInput(msId));
        var grpRes = await center.ExecuteChangeGroupsAsync(new PublishGroupsExecuteInput(grpPrep.TicketId, [1, 2]));
        Assert.True(grpRes.Ok);
        Assert.Equal(2, grpRes.Receipt.Groups.Length);
        Assert.Equal(1, mock.ChangeGroupsCalls);

        var wdrPrep = await center.PrepareWithdrawPublishAsync(new PublishWithdrawPrepareInput(msId));
        Assert.Contains("已经被读到的收不回", wdrPrep.Warning);
        var wdrRes = await center.ExecuteWithdrawPublishAsync(new PublishWithdrawExecuteInput(wdrPrep.TicketId, Confirmed: true));
        Assert.True(wdrRes.Ok);
        Assert.Equal("withdrawn", wdrRes.State);
        Assert.Equal(1, mock.WithdrawCalls);

        // 11. Editing draft marks local receipt as notCurrent (发布的不是当前稿).
        var afterChunk = JsonSerializer.Serialize(new { paragraphs = new[] { new { text = "改稿之后的新内容。", originOp = "new", userEdited = false } } });
        await WorkerCallAsync(center, shiyeKey, "saveVolume", new
        {
            manuscriptId = msId,
            volumeId = volId,
            title = "第一卷",
            chunk = afterChunk,
            offset = 0,
            total = afterChunk.Length,
            commit = true,
            revision = rev
        });
        var msAfter = await WorkerCallAsync(center, shiyeKey, "manuscript", new { manuscriptId = msId, from = 0 });
        Assert.True(msAfter.GetProperty("manuscript").GetProperty("publishReceipt").GetProperty("notCurrent").GetBoolean());
    }

    [Fact]
    public async Task R96_OversizedStagedFileRejectedWithPublishTooLargeAndTempFileDeleted()
    {
        await using var mock = await MockOpenWorksServer.StartAsync();
        var vault = new InMemoryAccountSecretVault();
        var services = new BuiltinServices(home);
        string? stagedFullPath = null;
        await using var center = await StartCenterAsync(services, mock, vault,
            publishStageOverride: (workerHome, _) =>
            {
                var dir = Path.Combine(workerHome, "typeset-staging");
                Directory.CreateDirectory(dir);
                stagedFullPath = Path.Combine(dir, "oversize.json");
                var big = new byte[AppNetworkPolicy.DefaultMaxRequestBytes + 128];
                Array.Fill(big, (byte)'a');
                File.WriteAllBytes(stagedFullPath, big);
                var digest = Convert.ToHexStringLower(SHA256.HashData(big));
                return new StagedTypesetFilePointer("typeset-staging/oversize.json", digest, big.Length, "d1");
            });
        var (wbKey, shiyeKey) = await InstallBundledAsync(center, services);
        await LoginShiyeAsync(center, shiyeKey);
        var (msId, _, _) = await CreateManuscriptAsync(center, wbKey, shiyeKey, "超大书稿", "著者", "正文。");

        var err = await Assert.ThrowsAsync<HostError>(() => center.PreflightPublishAsync(new PublishPreflightInput(msId)));
        Assert.Equal("PUBLISH_TOO_LARGE", err.Code);
        Assert.NotNull(stagedFullPath);
        Assert.False(File.Exists(stagedFullPath));
        Assert.Equal(0, mock.CreateWorkCalls);
        Assert.Equal(0, mock.GroupsQueries);
    }

    [Fact]
    public async Task R97_NetworkDropsAfterSubmitAndAfterPublish_PersistUnknownOutcome_ZeroAutoRetry_QueryFirstRecovery()
    {
        await using var mock = await MockOpenWorksServer.StartAsync();
        var vault = new InMemoryAccountSecretVault();
        var services = new BuiltinServices(home);

        string wbKey;
        string shiyeKey;
        string msId;
        string volId;
        long rev;

        // Session 1: Drop after Step 1 finish -> PUBLISH_OUTCOME_UNKNOWN (stage=submit), 0 auto-retries!
        await using (var center1 = await StartCenterAsync(services, mock, vault))
        {
            (wbKey, shiyeKey) = await InstallBundledAsync(center1, services);
            await LoginShiyeAsync(center1, shiyeKey);
            (msId, volId, rev) = await CreateManuscriptAsync(center1, wbKey, shiyeKey, "断网恢复测试稿", "著者", "第一版清净正文。");
            Assert.True((await center1.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0, confirmConsentFromTrustedUi: true)).Ok);

            var pre1 = await center1.PreflightPublishAsync(new PublishPreflightInput(msId));
            mock.DropAfterFinish = true;
            var dropErr = await Assert.ThrowsAsync<HostError>(() =>
                center1.ExecutePublishAsync(new PublishExecuteInput(pre1.TicketId!, [1], NoticeChecked: true)));
            Assert.Equal("PUBLISH_OUTCOME_UNKNOWN", dropErr.Code);
            Assert.Equal(1, mock.CreateWorkCalls);
            Assert.Equal(1, mock.FinishCalls);
            Assert.Equal(0, mock.PublishCalls);
        }

        // Session 2 (Host restart!): unknownOutcome MUST survive restart and block new preflight until reconcile!
        await using (var center2 = await StartCenterAsync(services, mock, vault))
        {
            var blockedPre = await center2.PreflightPublishAsync(new PublishPreflightInput(msId));
            Assert.False(blockedPre.Ready);
            Assert.True(blockedPre.UnknownOutcome);
            Assert.Equal("submit", blockedPre.UnknownStage);
            Assert.Equal(1, mock.CreateWorkCalls); // ZERO retries!

            // Read-only reconcile finds remote version 1 in `ready` state -> complete_publish without resubmitting!
            var rec1 = await center2.ReconcilePublishAsync(new PublishReconcileInput(msId));
            Assert.True(rec1.Found);
            Assert.True(rec1.WasUnknown);
            Assert.Equal("ready", rec1.RemoteState);
            Assert.Equal("complete_publish", rec1.NextAction);
            Assert.Equal(1, mock.CreateWorkCalls);
            Assert.Equal(0, mock.CreateVersionCalls);

            // Step 2 only (`publish_only`) finishes publishing version 1 without creating version 2!
            var pubOnlyPre = await center2.PreflightPublishAsync(new PublishPreflightInput(msId, Action: "publish_only"));
            Assert.True(pubOnlyPre.Ready);
            var pubOnlyRes = await center2.ExecutePublishAsync(new PublishExecuteInput(pubOnlyPre.TicketId!, [1], NoticeChecked: true));
            Assert.True(pubOnlyRes.Ok);
            Assert.Equal("live", pubOnlyRes.State);
            Assert.Equal(1, pubOnlyRes.Version);
            Assert.Equal(1, mock.CreateWorkCalls);
            Assert.Equal(0, mock.CreateVersionCalls);
            Assert.Equal(1, mock.PublishCalls);

            // Now edit -> version 2 -> drop AFTER publish -> reconcile settles cleanly as `live` with 0 duplicate publishes!
            var v2Chunk = JsonSerializer.Serialize(new { paragraphs = new[] { new { text = "第二版正文，测上架后断网。", originOp = "new", userEdited = false } } });
            var savedV2 = await WorkerCallAsync(center2, shiyeKey, "saveVolume", new
            {
                manuscriptId = msId,
                volumeId = volId,
                title = "第一卷",
                chunk = v2Chunk,
                offset = 0,
                total = v2Chunk.Length,
                commit = true,
                revision = rev
            });
            rev = savedV2.GetProperty("revision").GetInt64();
            Assert.True((await center2.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0)).Ok);

            var preV2 = await center2.PreflightPublishAsync(new PublishPreflightInput(msId));
            mock.DropAfterPublish = true;
            var dropPubErr = await Assert.ThrowsAsync<HostError>(() =>
                center2.ExecutePublishAsync(new PublishExecuteInput(preV2.TicketId!, [1], NoticeChecked: true)));
            Assert.Equal("PUBLISH_OUTCOME_UNKNOWN", dropPubErr.Code);
            Assert.Equal(1, mock.CreateVersionCalls);
            Assert.Equal(2, mock.PublishCalls); // Exactly 1 publish call for v2, zero auto-retry!

            var rec2 = await center2.ReconcilePublishAsync(new PublishReconcileInput(msId));
            Assert.True(rec2.Found);
            Assert.True(rec2.WasUnknown);
            Assert.Equal("live", rec2.RemoteState);
            Assert.Equal("none", rec2.NextAction);
            Assert.Equal(2, rec2.Receipt!.Version);
            Assert.Equal(2, mock.PublishCalls); // Still 2!

            // Now edit -> version 3 -> Step 1 ok, Step 2 clean HTTP 500 -> receipt kept as `ready` (NOT unknown), allowing publish_only!
            var v3Chunk = JsonSerializer.Serialize(new { paragraphs = new[] { new { text = "第三版正文，测第二步明确报错。", originOp = "new", userEdited = false } } });
            await WorkerCallAsync(center2, shiyeKey, "saveVolume", new
            {
                manuscriptId = msId,
                volumeId = volId,
                title = "第一卷",
                chunk = v3Chunk,
                offset = 0,
                total = v3Chunk.Length,
                commit = true,
                revision = rev
            });
            Assert.True((await center2.TypesetManuscriptAsync(msId, TypesetInitiator.User, false, 0)).Ok);
            var preV3 = await center2.PreflightPublishAsync(new PublishPreflightInput(msId));
            mock.FailPublishStatus = 500;
            var step2Err = await Assert.ThrowsAsync<HostError>(() =>
                center2.ExecutePublishAsync(new PublishExecuteInput(preV3.TicketId!, [1], NoticeChecked: true)));
            Assert.Equal("PUBLISH_UPSTREAM_FAILED", step2Err.Code);

            var msV3 = await WorkerCallAsync(center2, shiyeKey, "manuscript", new { manuscriptId = msId, from = 0 });
            Assert.Equal("ready", msV3.GetProperty("manuscript").GetProperty("publishReceipt").GetProperty("state").GetString());
        }
    }
}

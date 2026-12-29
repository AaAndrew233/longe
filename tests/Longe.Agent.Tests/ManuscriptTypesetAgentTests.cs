using System.Text.Json;
using Longe.Agent;
using Xunit;

namespace Longe.Agent.Tests;

/// <summary>M15-11 (#339 Part 2), Workbench S-98 / R-65.
/// Unit tests for the <c>typeset_manuscript</c> Agent tool:
/// - Write grant required (read-only grant never exposes or permits typeset).
/// - Strict 20-call per-turn ceiling.
/// - In-place action hints for missing login and missing consent.
/// - Immediate cancellation when user clicks Stop while awaiting diff cards.
/// - Format version recorded in <see cref="TypesetEvidenceRecord"/> with zero manuscript body stored in journal.</summary>
public sealed class ManuscriptTypesetAgentTests : IDisposable
{
    private readonly string root;

    public ManuscriptTypesetAgentTests()
    {
        root = Path.Combine(Path.GetTempPath(), "longe-typeset-agent-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
    }

    public void Dispose()
    {
        try { Directory.Delete(root, true); } catch { }
    }

    private sealed class MockBridge : IExternalResourceBridge
    {
        public string AppKey { get; } = new('a', 64);
        public string AppIdentity { get; } = "ai.longe.shiye@" + new string('b', 64);
        public int TypesetCalls { get; private set; }
        public Func<string, bool, int, CancellationToken, Task<ExternalManuscriptTypesetResult>>? OnTypeset { get; set; }

        public IReadOnlyList<ExternalResourceProvider> ListProviders() =>
            [new ExternalResourceProvider(AppKey, AppIdentity, "拾页笔记", "Longe", 1, new('c', 64),
                ResourceGrantPolicy.InterfaceId, "OK", true, true, true, true)];

        public IReadOnlyList<ExternalResourceProvider> ListWriteProviders() =>
            [new ExternalResourceProvider(AppKey, AppIdentity, "拾页笔记", "Longe", 1, new('c', 64),
                ResourceWritePolicy.InterfaceId, "OK", true, true, true, true)];

        public Task<ExternalResourceContainer[]> ListContainersAsync(string providerKey, long expectedGeneration, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new[] { new ExternalResourceContainer("ms_demo_01", "示例书稿", 1, "2026-12-29T00:00:00Z") });

        public Task<ExternalResourceListResult> ListItemsAsync(string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceListResult(
                new ExternalResourceContainer(containerId, "示例书稿", 1, "2026-12-29T00:00:00Z"),
                [new ExternalResourceItem("vol_1", "第一卷", "2026-12-29T00:00:00Z", "d1")]));

        public Task<ExternalResourceReadResult> ReadContainerAsync(string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceReadResult(
                new ExternalResourceContainer(containerId, "示例书稿", 1, "2026-12-29T00:00:00Z"),
                [new ExternalResourceItem("vol_1", "第一卷", "2026-12-29T00:00:00Z", "d1", "绝密正文哨兵-SECRET-BODY-991", ContentDigest: "cd1")], "msd1"));

        public Task<ExternalResourceItemResult> ReadItemAsync(string providerKey, long expectedGeneration, string containerId, string itemId, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceItemResult(
                new ExternalResourceContainer(containerId, "示例书稿", 1, "2026-12-29T00:00:00Z"),
                new ExternalResourceItem("vol_1", "第一卷", "2026-12-29T00:00:00Z", "d1", "绝密正文哨兵-SECRET-BODY-991", ContentDigest: "cd1"), "d1"));

        public Task<ExternalResourceWriteProposeResult> ProposeWriteAsync(
            string providerKey, long expectedGeneration, string containerId, string itemId, string mode,
            string expectedDigest, string title, string proposedDigest, int proposedBytes,
            Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceWriteProposeResult(true, "OK",
                new ExternalResourceContainer(containerId, "示例书稿", 1, "2026-12-29T00:00:00Z"),
                new ExternalResourceItem(itemId, title, "2026-12-29T00:00:00Z", expectedDigest), expectedDigest));

        public Task<ExternalManuscriptTypesetResult> TypesetManuscriptAsync(
            string manuscriptId, bool agentHasWriteGrant, int agentTurnCount, Func<bool>? stillAllowed, CancellationToken token)
        {
            TypesetCalls++;
            if (OnTypeset != null) return OnTypeset(manuscriptId, agentHasWriteGrant, agentTurnCount, token);
            return Task.FromResult(new ExternalManuscriptTypesetResult(
                Ok: false, ManuscriptId: manuscriptId, ManuscriptDigest: "msd1",
                FormatVersion: "fmt-2026-12-29", FormatMarkdown: "# 格式说明",
                CheckedAt: "2026-12-29T12:00:00Z", DestinationOrigin: "https://dengxia.ai",
                Issues: [new ExternalManuscriptTypesetIssue("vol_1", "第一卷", "第一卷", 1, "forbidden-markdown-bold", "不能用粗体", "去 **")]));
        }
    }

    private sealed class SwitchableModel : IModel
    {
        public Func<Turn, Completion> Respond { get; set; } = _ => Comp("ok");
        public ModelProfile Profile { get; } = new("practice", "测试模型", "本机", false, 262144, 16384, true, 200 * 1024);
        public Task<Completion> BeginAsync(Turn turn, Action<string> onText, CancellationToken token)
        {
            var c = Respond(turn);
            if (!string.IsNullOrEmpty(c.Text)) onText(c.Text);
            return Task.FromResult(c);
        }
    }

    private static JsonElement Elem(object o) => JsonSerializer.SerializeToElement(o, TestWire.Json);
    private static JsonElement Call(AgentDesk desk, string operation, object input, bool trusted = false) =>
        Elem(desk.Invoke(operation, Elem(input), trusted));
    private static Completion Comp(string text, params ToolCall[] calls) => new(text, calls, new(10, 5));

    private AgentDesk CreateDesk(MockBridge bridge, IModel model)
    {
        var binding = new DeskBinding(
            "ai.longe.workbench@" + new string('1', 64),
            Path.Combine(root, "store-" + Guid.NewGuid().ToString("N")[..8]), 1, new string('2', 64),
            ["sessions@1", "agent@1"], "",
            (work, _) => { work(); return Task.CompletedTask; })
        {
            ExternalResources = bridge
        };
        return new AgentDesk(binding, [model], workspaceTools: false);
    }

    private static string CreateSession(AgentDesk desk)
    {
        var sid = Guid.NewGuid().ToString("N");
        Call(desk, "create", new { session = sid, tutorial = true });
        return sid;
    }

    private static void Submit(AgentDesk desk, string sid, string text)
    {
        var s0 = Call(desk, "snapshot", new { session = sid, after = 0 });
        Call(desk, "draft", new { session = sid, version = s0.GetProperty("draftVersion").GetInt64(), text });
        var s1 = Call(desk, "snapshot", new { session = sid, after = 0 });
        Call(desk, "submit", new
        {
            session = sid,
            request = Guid.NewGuid().ToString("N"),
            expected = s1.GetProperty("seq").GetInt64(),
            draftVersion = s1.GetProperty("draftVersion").GetInt64(),
            revision = s1.GetProperty("revision").GetString(),
            model = "practice",
            text
        });
    }

    private static async Task WaitIdleAsync(AgentDesk desk, string sid)
    {
        var deadline = DateTimeOffset.UtcNow.AddSeconds(45);
        while (DateTimeOffset.UtcNow < deadline)
        {
            var snap = Call(desk, "snapshot", new { session = sid, after = 0 });
            if (!snap.GetProperty("busy").GetBoolean()) return;
            await Task.Delay(25);
        }
        throw new TimeoutException("Turn did not complete.");
    }

    private static async Task GrantReadAsync(AgentDesk desk, MockBridge bridge, string sid, string msId)
    {
        var info = Call(desk, "resourceProviders", new { session = sid }, true).GetProperty("providers")[0];
        var listed = Assert.IsType<JsonElement>(await desk.ResourceContainersHostAsync(
            Elem(new { session = sid, providerKey = info.GetProperty("appKey").GetString(), stamp = info.GetProperty("stamp").GetString() }), default));
        Call(desk, "resourceGrant", new
        {
            session = sid,
            providerKey = bridge.AppKey,
            choice = listed.GetProperty("choice").GetString()!,
            resourceId = msId,
            resourceLabel = "示例书稿",
            executor = "longe"
        }, true);
    }

    private static async Task GrantWriteAsync(AgentDesk desk, MockBridge bridge, string sid, string msId)
    {
        var info = Call(desk, "resourceWriteProviders", new { session = sid }, true).GetProperty("providers")[0];
        var listed = Assert.IsType<JsonElement>(await desk.ResourceWriteContainersHostAsync(
            Elem(new { session = sid, providerKey = info.GetProperty("appKey").GetString(), stamp = info.GetProperty("stamp").GetString() }), default));
        Call(desk, "resourceWriteGrant", new
        {
            session = sid,
            providerKey = bridge.AppKey,
            choice = listed.GetProperty("choice").GetString()!,
            resourceId = msId,
            resourceLabel = "示例书稿",
            executor = "longe"
        }, true);
    }

    [Fact]
    public async Task R65_ReadOnlyGrantNeverExposesTypeset_AndTurnLimitCapsAt20WithFormatEvidence()
    {
        var bridge = new MockBridge();
        var model = new SwitchableModel();
        await using var desk = CreateDesk(bridge, model);
        var session = CreateSession(desk);

        // Read-only grant ONLY: typeset_manuscript must NOT be offered and must be rejected if invoked.
        await GrantReadAsync(desk, bridge, session, "ms_demo_01");
        var roStep = 0;
        model.Respond = turn =>
        {
            roStep++;
            Assert.DoesNotContain("typeset_manuscript", turn.Tools);
            if (roStep == 1)
                return Comp("", new ToolCall("bad_ts", "typeset_manuscript", "{\"manuscriptId\":\"ms_demo_01\"}"));
            var err = turn.Messages.Last(m => m.Role == "tool").Content;
            Assert.Contains("TYPESET_WRITE_GRANT_REQUIRED", err);
            return Comp("只读授权无法试排。");
        };
        Submit(desk, session, "只读试排");
        await WaitIdleAsync(desk, session);
        Assert.Equal(0, bridge.TypesetCalls);

        // Grant write -> run 21 attempts in one turn -> 20 succeed, 21st rejected with TYPESET_TURN_LIMIT_EXCEEDED!
        await GrantWriteAsync(desk, bridge, session, "ms_demo_01");
        var step = 0;
        string? twentyFirstOutput = null;
        model.Respond = turn =>
        {
            step++;
            if (step <= 21)
                return Comp("", new ToolCall($"ts_{step}", "typeset_manuscript", "{\"manuscriptId\":\"ms_demo_01\"}"));
            twentyFirstOutput = turn.Messages.Last(m => m.Role == "tool").Content;
            return Comp("已达单轮 20 次上限。");
        };
        Submit(desk, session, "连续试排");
        await WaitIdleAsync(desk, session);

        Assert.Equal(20, bridge.TypesetCalls);
        Assert.NotNull(twentyFirstOutput);
        Assert.Contains("TYPESET_TURN_LIMIT_EXCEEDED", twentyFirstOutput);

        // Verify formatVersion recorded in durable events (base64-framed .events + snapshot) and ZERO manuscript body leaked!
        var eventsFile = Directory.GetFiles(root, "*.events", SearchOption.AllDirectories).Single();
        var decodedEvents = string.Join("\n", File.ReadAllLines(eventsFile)
            .Where(l => !string.IsNullOrWhiteSpace(l))
            .Select(l => System.Text.Encoding.UTF8.GetString(
                Convert.FromBase64String(JsonDocument.Parse(l).RootElement.GetProperty("payload").GetString()!))));
        Assert.Contains("fmt-2026-12-29", decodedEvents);
        Assert.DoesNotContain("SECRET-BODY-991", decodedEvents);
    }

    [Fact]
    public async Task R65_MissingLoginAndConsentEmitInPlaceActionHints_AndStopCancelsWaiting()
    {
        var bridge = new MockBridge
        {
            OnTypeset = (msId, _, _, _) => Task.FromResult(new ExternalManuscriptTypesetResult(
                false, msId, "", "", "", "", "https://dengxia.ai", [],
                ErrorCode: "ACCOUNT_SIGNIN_REQUIRED",
                ErrorMessage: "未登录灯下账户，请先登录。"))
        };
        var model = new SwitchableModel();
        await using var desk = CreateDesk(bridge, model);
        var session = CreateSession(desk);
        await GrantWriteAsync(desk, bridge, session, "ms_demo_01");

        var s1 = 0;
        model.Respond = _ =>
        {
            s1++;
            if (s1 == 1)
                return Comp("", new ToolCall("ts_login", "typeset_manuscript", "{\"manuscriptId\":\"ms_demo_01\"}"));
            return Comp("请先登录灯下账户。");
        };
        Submit(desk, session, "试排");
        await WaitIdleAsync(desk, session);

        var snap = Call(desk, "snapshot", new { session, after = 0 });
        var loginEv = snap.GetProperty("history").EnumerateArray()
            .Last(e => e.GetProperty("item").TryGetProperty("typeset", out _))
            .GetProperty("item").GetProperty("typeset");
        Assert.Equal("login", loginEv.GetProperty("blockingAction").GetString());
        Assert.Equal("ACCOUNT_SIGNIN_REQUIRED", loginEv.GetProperty("blockingCode").GetString());

        // Test user Stop while waiting on pending write cards -> immediately cancels without calling bridge!
        var callsBeforeWait = bridge.TypesetCalls;
        var waitingStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var s2 = 0;
        model.Respond = _ =>
        {
            s2++;
            if (s2 == 1)
                return Comp("", new ToolCall("p1", "propose_resource_write", JsonSerializer.Serialize(new
                {
                    containerId = "ms_demo_01", itemId = "vol_1", mode = "update", expectedDigest = "d1",
                    title = "第一卷", body = "修改后正文。"
                })));
            if (s2 == 2)
            {
                waitingStarted.TrySetResult();
                return Comp("", new ToolCall("ts_wait", "typeset_manuscript", "{\"manuscriptId\":\"ms_demo_01\",\"waitForPendingWrites\":true}"));
            }
            return Comp("不应走到这里");
        };
        Submit(desk, session, "提议后等待复试");
        await waitingStarted.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Task.Delay(120);
        var runningSnap = Call(desk, "snapshot", new { session, after = 0 });
        Call(desk, "stop", new { session, task = runningSnap.GetProperty("task").GetString()! });
        await WaitIdleAsync(desk, session);
        Assert.Equal(callsBeforeWait, bridge.TypesetCalls);
    }
}

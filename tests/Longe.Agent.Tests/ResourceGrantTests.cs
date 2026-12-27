using System.Text.Json;
using Longe.Agent;
using Xunit;

namespace Longe.Agent.Tests;

/// <summary>M6 #136, D-68, D-71 §7, D-105. Generalized #62/#63 single-resource grant, one-time receipt,
/// zero-leak cross-book/write/executor rejection, revoke-drops-late-result and lifecycle invalidation.</summary>
public sealed class ResourceGrantTests : IDisposable
{
    private readonly string root;

    public ResourceGrantTests()
    {
        root = Path.Combine(Path.GetTempPath(), "longe-resource-grant-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
    }

    public void Dispose()
    {
        try { Directory.Delete(root, true); } catch { }
    }

    private sealed class MockStorageGate : IStorageGate
    {
        public bool AllowsRequest { get; set; } = true;
        public bool AllowsAutomatic { get; set; } = true;
        public bool AllowsChange { get; set; } = true;
        public bool Report(Exception error, string domain) => false;
    }

    private sealed class MockBridge : IExternalResourceBridge
    {
        public string AppKey { get; set; } = new('a', 64);
        public string AppIdentity { get; set; } = "ai.longe.shiye@" + new string('b', 64);
        public string AppName { get; set; } = "拾页笔记";
        public long Generation { get; set; } = 1;
        public string ConsentDigest { get; set; } = new('c',64);
        public bool DuplicateIds { get; set; }
        public bool Usable { get; set; } = true;
        public string StatusCode { get; set; } = "OK";
        public bool Wired { get; set; } = true;
        public int ReadCalls { get; set; }
        public TaskCompletionSource<ExternalResourceReadResult>? HoldNextRead { get; set; }
        public TaskCompletionSource? ReadEntered { get; set; }

        public IReadOnlyList<ExternalResourceProvider> ListProviders() => Wired
            ? [new ExternalResourceProvider(AppKey, AppIdentity, AppName, "本机开发者", Generation,
                ConsentDigest, ResourceGrantPolicy.InterfaceId, StatusCode, Usable, Usable)]
            : [];

        public Task<ExternalResourceContainer[]> ListContainersAsync(string providerKey, long expectedGeneration, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new[]
            {
                new ExternalResourceContainer("bk_alpha", "山谷书店", 2, "2026-12-25T09:00:00Z"),
                new ExternalResourceContainer(DuplicateIds ? "bk_alpha" : "bk_beta", "山谷书店", 1, "2026-12-25T10:00:00Z")
            });

        public Task<ExternalResourceListResult> ListItemsAsync(string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceListResult(null, []));

        public async Task<ExternalResourceReadResult> ReadContainerAsync(string providerKey, long expectedGeneration, string containerId, Func<bool>? stillAllowed, CancellationToken token)
        {
            ReadCalls++;
            ReadEntered?.TrySetResult();
            if (HoldNextRead is { } hold)
            {
                var res = await hold.Task.ConfigureAwait(false);
                if (stillAllowed?.Invoke() == false) throw new DeskError("REVOKED");
                return res;
            }
            if (containerId == "bk_alpha")
                return new ExternalResourceReadResult(
                    new ExternalResourceContainer("bk_alpha", "山谷书店", 1, "2026-12-25T09:00:00Z"),
                    [new ExternalResourceItem("nt_a1", "冬季书单", "2026-12-25T09:00:00Z", "d_a1", "甲本记录：《山中来信》。")],
                    "digest_alpha_001");
            return new ExternalResourceReadResult(
                new ExternalResourceContainer("bk_beta", "山谷书店", 1, "2026-12-25T10:00:00Z"),
                [new ExternalResourceItem("nt_b1", "密记", "2026-12-25T10:00:00Z", "d_b1", "SECRET-BETA-99142")],
                "digest_beta_001");
        }

        public Task<ExternalResourceItemResult> ReadItemAsync(string providerKey, long expectedGeneration, string containerId, string itemId, Func<bool>? stillAllowed, CancellationToken token) =>
            Task.FromResult(new ExternalResourceItemResult(null, null, ""));
    }

    private sealed class OneShotToolModel(Func<Turn, Completion> respond) : IModel
    {
        public ModelProfile Profile { get; } = new("practice", "测试模型", "本机", false, 262144, 16384, true, 200 * 1024);
        public Task<Completion> BeginAsync(Turn turn, Action<string> onText, CancellationToken token)
        {
            var c = respond(turn);
            onText(c.Text);
            return Task.FromResult(c with { Usage = new(10, 10) });
        }
    }

    private DeskBinding Binding(MockBridge bridge, MockStorageGate? gate = null) =>
        new("ai.longe.workbench@test", Path.Combine(root, "store"), 1, new string('d', 64),
            ["sessions@1", "agent@1"], "", (a, ct) => { a(); return Task.CompletedTask; })
        {
            ExternalResources = bridge,
            Storage = gate
        };

    private static JsonElement Elem(object o) => JsonSerializer.SerializeToElement(o, TestWire.Json);

    private static JsonElement Call(AgentDesk desk, string operation, object input, bool trusted = false) =>
        Elem(desk.Invoke(operation, Elem(input), trusted));

    private static async Task<string> Choice(AgentDesk desk, string sid)
    {
        var info = Call(desk, "resourceProviders", new { session = sid }, true).GetProperty("providers")[0];
        var input = Elem(new { session=sid, providerKey=info.GetProperty("appKey"), stamp=info.GetProperty("stamp") });
        var listed = Assert.IsType<JsonElement>(await desk.ResourceContainersHostAsync(input, default));
        return listed.GetProperty("choice").GetString()!;
    }

    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => now;
        public void Expire() => now=now.AddMinutes(30);
    }

    private static string NewSession(AgentDesk desk, string? agent = null)
    {
        var sid = Wire.Id();
        desk.Invoke("create", Elem(new { session = sid, tutorial = agent == null, agent }), false);
        return sid;
    }

    private static async Task WaitIdleAsync(AgentDesk desk, string sid)
    {
        for (var i = 0; i < 200; i++)
        {
            var snap = Call(desk, "snapshot", new { session = sid, after = 0 });
            if (!snap.GetProperty("busy").GetBoolean()) return;
            await Task.Delay(25);
        }
        throw new TimeoutException("Session did not reach idle.");
    }

    [Fact]
    public async Task SingleBookGrant_FreezesSnapshot_SummarizesWithSource_AndConsumesOnce()
    {
        var bridge = new MockBridge();
        await using var desk = new AgentDesk(Binding(bridge), [new PracticeModel()], workspaceTools: false);
        var sid = NewSession(desk);

        // Before grant: no reads allowed, no grant visible.
        var before = Call(desk, "resourceState", new { session = sid });
        Assert.False(before.GetProperty("hasGrant").GetBoolean());

        // Trusted owner grants single book bk_alpha only.
        var sid2 = NewSession(desk);
        var grant2 = Call(desk, "resourceGrant", new
        {
            session = sid2, providerKey = bridge.AppKey, choice = await Choice(desk,sid2), resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "longe"
        }, true);
        Assert.True(grant2.GetProperty("usable").GetBoolean());
        Assert.Equal("approved", grant2.GetProperty("status").GetString());
        desk.Invoke("draft", Elem(new { session = sid2, version = 0L, text = "请总结这本笔记" }), false);
        var snap2 = Call(desk, "snapshot", new { session = sid2, after = 0 });
        desk.Invoke("submit", Elem(new
        {
            session = sid2, request = Wire.Id(), expected = snap2.GetProperty("seq").GetInt64(),
            draftVersion = snap2.GetProperty("draftVersion").GetInt64(),
            revision = snap2.GetProperty("revision").GetString(),
            model = "practice", text = "请总结这本笔记"
        }), false);
        await WaitIdleAsync(desk, sid2);

        var finalSnap = Call(desk, "snapshot", new { session = sid2, after = 0 });
        var allText = finalSnap.GetProperty("history").GetRawText();
        Assert.Contains("bk_alpha", allText);
        Assert.Contains("冬季书单", allText);
        Assert.Contains("山中来信", allText);
        Assert.Contains("digest_alpha", allText);
        Assert.DoesNotContain("SECRET-BETA-99142", allText);
        Assert.DoesNotContain("bk_beta", allText);
        // One-time receipt consumed!
        Assert.Equal("consumed", finalSnap.GetProperty("resource").GetProperty("status").GetString());
        Assert.False(finalSnap.GetProperty("resource").GetProperty("usable").GetBoolean());
        Assert.Equal(1, bridge.ReadCalls);
        // Verify journal recorded #62 provenance bound to exact appIdentity/appGeneration/resourceId/read/executor.
        Assert.Contains(bridge.AppIdentity, allText);
    }

    [Fact]
    public async Task CrossBook_Write_And_OtherExecutor_AreDeniedWithoutLeaking()
    {
        var bridge = new MockBridge();
        var model = new OneShotToolModel(turn =>
        {
            var toolOuts = turn.Messages.Where(m => m.Role == "tool").Select(m => m.Content).ToArray();
            if (toolOuts.Length == 0)
                return new Completion("", [
                    new ToolCall("c1", "read_resource", """{"resourceId":"bk_beta","action":"read"}"""),
                    new ToolCall("c2", "read_resource", """{"resourceId":"bk_alpha","action":"write"}""")
                ], new(0, 0));
            return new Completion("REFUSALS:" + string.Join("|", toolOuts), [], new(0, 0));
        });
        await using var desk = new AgentDesk(Binding(bridge), [model], workspaceTools: false);
        var sid = NewSession(desk);
        desk.Invoke("resourceGrant", Elem(new
        {
            session = sid, providerKey = bridge.AppKey, choice = await Choice(desk,sid), resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "longe"
        }), true);
        desk.Invoke("draft", Elem(new { session = sid, version = 0L, text = "尝试越权" }), false);
        var snap = Call(desk, "snapshot", new { session = sid, after = 0 });
        desk.Invoke("submit", Elem(new
        {
            session = sid, request = Wire.Id(), expected = snap.GetProperty("seq").GetInt64(),
            draftVersion = snap.GetProperty("draftVersion").GetInt64(),
            revision = snap.GetProperty("revision").GetString(),
            model = "practice", text = "尝试越权"
        }), false);
        await WaitIdleAsync(desk, sid);

        var history = Call(desk, "snapshot", new { session = sid, after = 0 }).GetProperty("history").GetRawText();
        Assert.Contains("DENIED:CROSS_RESOURCE", history);
        Assert.Contains("DENIED:WRITE_NOT_ALLOWED", history);
        Assert.DoesNotContain("SECRET-BETA-99142", history);
        Assert.Equal(0, bridge.ReadCalls);

        // Executor mismatch: granting to liupei is rejected.
        var liupeiSid = NewSession(desk, agent: "liupei");
        var err = Assert.Throws<DeskError>(() => desk.Invoke("resourceGrant", Elem(new
        {
            session = liupeiSid, providerKey = bridge.AppKey, resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "liupei"
        }), true));
        Assert.Equal("DENIED", err.Code);
    }

    [Fact]
    public async Task RevokeDuringInFlightCall_SucceedsUnderStoragePaused_AndDropsLateResult()
    {
        var bridge = new MockBridge
        {
            HoldNextRead = new(TaskCreationOptions.RunContinuationsAsynchronously),
            ReadEntered = new(TaskCreationOptions.RunContinuationsAsynchronously)
        };
        var gate = new MockStorageGate();
        await using var desk = new AgentDesk(Binding(bridge, gate), [new PracticeModel()], workspaceTools: false);
        var sid = NewSession(desk);
        desk.Invoke("resourceGrant", Elem(new
        {
            session = sid, providerKey = bridge.AppKey, choice = await Choice(desk,sid), resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "longe"
        }), true);
        desk.Invoke("draft", Elem(new { session = sid, version = 0L, text = "总结甲本" }), false);
        var snap = Call(desk, "snapshot", new { session = sid, after = 0 });
        desk.Invoke("submit", Elem(new
        {
            session = sid, request = Wire.Id(), expected = snap.GetProperty("seq").GetInt64(),
            draftVersion = snap.GetProperty("draftVersion").GetInt64(),
            revision = snap.GetProperty("revision").GetString(),
            model = "practice", text = "总结甲本"
        }), false);

        await bridge.ReadEntered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        // Flip storage to paused (Host R-27) and revoke from another window while read is in flight!
        gate.AllowsChange = false;
        var revoked = Call(desk, "resourceRevoke", new { session = sid }, true);
        Assert.Equal(1, revoked.GetProperty("revoked").GetInt32());
        Assert.Equal("revoked", revoked.GetProperty("state").GetProperty("status").GetString());

        // Deliver late provider result!
        bridge.HoldNextRead.TrySetResult(new ExternalResourceReadResult(
            new ExternalResourceContainer("bk_alpha", "山谷书店", 1, ""),
            [new ExternalResourceItem("nt_late", "迟到", "", "d_late", "LATE-SECRET-SHOULD-DROP")],
            "d_late"));
        await WaitIdleAsync(desk, sid);

        var finalHistory = Call(desk, "snapshot", new { session = sid, after = 0 }).GetProperty("history").GetRawText();
        Assert.DoesNotContain("LATE-SECRET-SHOULD-DROP", finalHistory);
    }

    [Fact]
    public async Task DisableEnable_And_UninstallReinstall_InvalidateOldGrant()
    {
        var bridge = new MockBridge();
        await using var desk = new AgentDesk(Binding(bridge), [new PracticeModel()], workspaceTools: false);
        var sid = NewSession(desk);
        desk.Invoke("resourceGrant", Elem(new
        {
            session = sid, providerKey = bridge.AppKey, choice = await Choice(desk,sid), resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "longe"
        }), true);
        Assert.True(Call(desk, "resourceState", new { session = sid }).GetProperty("usable").GetBoolean());

        // Disable -> Enable bumps appGeneration from 1 to 2.
        desk.PackageStopped("ai.longe.shiye");
        bridge.Generation = 2;
        desk.ResourceGenerationChanged(bridge.AppIdentity, 2);
        var afterToggle = Call(desk, "resourceState", new { session = sid });
        Assert.False(afterToggle.GetProperty("usable").GetBoolean());

        // Re-grant on gen 2, then uninstall -> wiring disappears.
        desk.Invoke("resourceGrant", Elem(new
        {
            session = sid, providerKey = bridge.AppKey, choice = await Choice(desk,sid), resourceId = "bk_alpha", resourceLabel = "山谷书店", executor = "longe"
        }), true);
        bridge.Wired = false;
        desk.PackageStopped("ai.longe.shiye");
        var afterUninstall = Call(desk, "resourceState", new { session = sid });
        Assert.False(afterUninstall.GetProperty("usable").GetBoolean());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task R54_归档后恢复不得复活旧回执和待确认书目(bool wholeGroup)
    {
        var bridge = new MockBridge();
        var local=new SessionOrganizationDeskTests.ScriptModel(_=>new Completion("收到。",[],new(1,1)));
        await using var desk = new AgentDesk(Binding(bridge), [new PracticeModel(),local], workspaceTools: false);
        var sid = wholeGroup ? await SessionOrganizationDeskTests.CreateCompletedSession(desk,"成员一") : NewSession(desk);
        JsonElement Confirm(string choice) => Call(desk, "resourceGrant", new
        {
            session = sid, providerKey = bridge.AppKey, choice, resourceId = "bk_alpha", resourceLabel = "山谷书店"
        }, true);
        Assert.True(Confirm(await Choice(desk, sid)).GetProperty("usable").GetBoolean());
        var pending = await Choice(desk, sid);
        foreach (var action in new[] { "archive", "restore" })
        {
            var expected = Call(desk, "snapshot", new { session = sid }).GetProperty("seq").GetInt64();
            if (wholeGroup && action=="archive")
            {
                var second=await SessionOrganizationDeskTests.CreateCompletedSession(desk,"成员二");
                var sessions=new[]{sid,second};
                var created=Call(desk,"organization",new {action="createGroup",expectedOrgRevision=0L,name="待归档",sessions});
                var archived=Call(desk,"organization",new {
                    action="archiveGroup",expectedOrgRevision=created.GetProperty("orgRevision"),
                    groupId=created.GetProperty("group").GetProperty("id"),
                    members=sessions.Select(id=>new {
                        session=id,expected=Call(desk,"snapshot",new {session=id}).GetProperty("seq").GetInt64()
                    }).ToArray()
                });
                Assert.Equal(2,archived.GetProperty("archived").GetArrayLength());
            }
            else Call(desk, "organize", new { session = sid, action, expected });
            var state = Call(desk, "resourceState", new { session = sid });
            Assert.False(state.GetProperty("usable").GetBoolean());
            Assert.Equal("revoked", state.GetProperty("status").GetString());
        }
        Assert.Equal("STALE", Assert.Throws<DeskError>(() => Confirm(pending)).Code);
        Assert.True(Confirm(await Choice(desk, sid)).GetProperty("usable").GetBoolean());
        Assert.Equal(0, bridge.ReadCalls);
    }

    [Fact]
    public async Task R54_ConfirmationRequiresDisplayedBookOriginalConsentAndUnexpiredSingleUseChoice()
    {
        var bridge = new MockBridge();
        var clock = new Clock();
        await using var desk = new AgentDesk(Binding(bridge), [new PracticeModel()], clock, workspaceTools: false);
        var sid = NewSession(desk);
        JsonElement Confirm(string? choice, string id="bk_alpha", string label="山谷书店") =>
            Call(desk,"resourceGrant",new {session=sid,providerKey=bridge.AppKey,choice,resourceId=id,resourceLabel=label},true);
        Assert.Equal("STALE",Assert.Throws<DeskError>(()=>Confirm(null)).Code);
        var preview = await Choice(desk,sid);
        Assert.Throws<DeskError>(()=>Confirm(preview,"unlisted"));
        Assert.Throws<DeskError>(()=>Confirm(preview,label:"伪造的标签"));
        bridge.ConsentDigest = new('d',64);
        Assert.Equal("STALE",Assert.Throws<DeskError>(()=>Confirm(preview)).Code);
        var expired = await Choice(desk,sid);
        clock.Expire();
        Assert.Equal("STALE",Assert.Throws<DeskError>(()=>Confirm(expired)).Code);
        var valid = await Choice(desk,sid);
        Assert.True(Confirm(valid).GetProperty("usable").GetBoolean());
        Assert.Equal("STALE",Assert.Throws<DeskError>(()=>Confirm(valid)).Code);
        bridge.ConsentDigest = new('e',64);
        Assert.False(Call(desk,"resourceState",new{session=sid}).GetProperty("usable").GetBoolean());
        bridge.DuplicateIds = true;
        Assert.Equal("BAD_INPUT",(await Assert.ThrowsAsync<DeskError>(()=>Choice(desk,sid))).Code);
        Assert.Equal(0,bridge.ReadCalls);
    }

    [Theory]
    [InlineData("expire")]
    [InlineData("rewire")]
    [InlineData("consume")]
    public async Task R54_RecheckAfterProviderAwaitAndRetireConsumedTool(string action)
    {
        var bridge = new MockBridge
        {
            HoldNextRead = new(TaskCreationOptions.RunContinuationsAsynchronously),
            ReadEntered = new(TaskCreationOptions.RunContinuationsAsynchronously)
        };
        var clock = new Clock();
        var seen = new List<Turn>();
        var model = new OneShotToolModel(turn =>
        {
            seen.Add(turn);
            return seen.Count == 1
                ? new("",[new ToolCall("r","read_resource",TestWire.Text(new{resourceId="bk_alpha"}))],new(0,0))
                : new("只读摘要",[],new(0,0));
        });
        await using var desk = new AgentDesk(Binding(bridge), [model], clock, workspaceTools:false);
        var sid = NewSession(desk);
        Call(desk,"resourceGrant",new {session=sid,providerKey=bridge.AppKey,choice=await Choice(desk,sid),
            resourceId="bk_alpha",resourceLabel="山谷书店"},true);
        desk.Invoke("draft",Elem(new {session=sid,version=0L,text="摘要"}),false);
        var snap=Call(desk,"snapshot",new {session=sid,after=0});
        desk.Invoke("submit",Elem(new {session=sid,request=Wire.Id(),expected=snap.GetProperty("seq").GetInt64(),
            draftVersion=snap.GetProperty("draftVersion").GetInt64(),revision=snap.GetProperty("revision").GetString(),
            model="practice",text="摘要"}),false);
        await bridge.ReadEntered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        if (action == "expire") clock.Expire();
        if (action == "rewire") bridge.ConsentDigest = new('d',64);
        bridge.HoldNextRead.SetResult(new ExternalResourceReadResult(
            new ExternalResourceContainer("bk_alpha","山谷书店",1,""),
            [new ExternalResourceItem("nt_late","迟到","","digest","DROPPED-RESOURCE-CANARY")],"digest"));
        await WaitIdleAsync(desk,sid);
        Assert.Single(seen,t=>t.Tools.Contains("read_resource"));
        Assert.Equal(1,bridge.ReadCalls);
        Assert.Equal(action=="consume" ? 2 : 1,seen.Count);
        Assert.Equal(action=="consume",seen.Any(t=>t.Messages.Any(m=>m.Content.Contains("DROPPED-RESOURCE-CANARY"))));
        Assert.DoesNotContain("DROPPED-RESOURCE-CANARY", Call(desk,"snapshot",new{session=sid,after=0}).GetRawText());
    }
}

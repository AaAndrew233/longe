using System.IO.Compression;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Longe.Agent;
using Longe.Core;
using Xunit;

namespace Longe.Host.Tests;

// D-121, Calendar A-1, A-3..A-5, A-7..A-10, R-1..R-7.
// End-to-end Host + real bundled Longe.Calendar.Worker + real AgentDesk & DesktopSqliteMemoryStore tests.
// route: GET /api/calendar/summary
// route: GET /api/calendar/footprint
// route: POST /api/calendar/memory
// route: POST /api/calendar/reminder/resolve
public sealed class CalendarHostTests : IDisposable
{
    private static readonly WorkerLimits Quick = new(TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(5), TimeSpan.FromSeconds(3));

    private readonly string home = Path.Combine(Path.GetTempPath(), "longe-cal-test-" + Guid.NewGuid().ToString("N")[..12]);

    public CalendarHostTests()
    {
        DevelopmentProfile.InitializeHost(home);
    }

    public void Dispose()
    {
        try { if (Directory.Exists(home)) Directory.Delete(home, recursive: true); } catch { }
    }

    private async Task<(HostRuntime Runtime, BuiltinServices Services, ApplicationCenter Center)> StartHostAsync(
        StorageHealth? health = null)
    {
        var services = new BuiltinServices(home, health);
        var runtime = new HostRuntime();
        await runtime.StartAsync();
        var center = new ApplicationCenter(home, runtime, services, health) { WorkerLimits = Quick, RestLimit = TimeSpan.FromSeconds(3) };
        services.ResourceBridge = (userKey, userGen) => new HostResourceBridge(center, userKey, userGen);
        services.CalendarBridge = (userKey, userGen) => new HostCalendarBridge(center, userKey, userGen);
        await center.StartAsync();
        return (runtime, services, center);
    }

    private static async Task<string> InstallBundleAsync(ApplicationCenter center, SignedBundle bundle)
    {
        var preview = center.Inspect(bundle);
        var change = new Command(Guid.NewGuid().ToString("N"), preview.Action, preview.Revision, preview.Generation, preview.Digest);
        var decision = new Decision(preview.Key, change, bundle, preview.Seal);
        var trial = center.PrepareTrial(decision);
        var receipt = await center.ApplyAsync(decision with { Trial = new TrialResult(trial.Stamp, true) });
        Assert.Equal("applied", receipt.Phase);
        return preview.Key;
    }

    private static async Task<(string WbKey, string CalKey)> LaunchBundledAsync(ApplicationCenter center, BuiltinServices services)
    {
        var byKey = services.Included.ToDictionary(
            b => VerifiedPackage.Hash(Encoding.UTF8.GetBytes(VerifiedPackage.Inspect(b.Bundle, b.PublicKey).Owner)),
            b => b.Bundle, StringComparer.Ordinal);
        if (center.State().Home is { Action: "prepare", Key: { } first })
            await InstallBundleAsync(center, byKey[first]);
        foreach (var item in center.State().Bundled.Where(b => b.Prepare))
            await InstallBundleAsync(center, byKey[item.Key]);
        var wbKey = center.State().Applications.Single(a => a.Id == "ai.longe.workbench").Key;
        var calKey = center.State().Applications.Single(a => a.Id == "ai.longe.calendar").Key;
        return (wbKey, calKey);
    }

    private static readonly JsonSerializerOptions RelaxedJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static async Task<JsonElement> AskCalAsync(ApplicationCenter center, string calKey, string op, object input)
    {
        var opened = await center.OpenAsync(calKey);
        var page = center.AttendWiring(calKey, opened.Generation, opened.Token, _ => { });
        try
        {
            return await center.CallWorkerAsync(page, op, JsonSerializer.SerializeToElement(input, RelaxedJson));
        }
        finally
        {
            center.LeaveWiring(page);
        }
    }

    [Fact]
    public async Task A1_A3_A8_BundledInstall_JournalChunking_LunarReminder_ExportAndUninstallStayRemoved()
    {
        var (runtime, services, center) = await StartHostAsync();
        try
        {
            var (wbKey, calKey) = await LaunchBundledAsync(center, services);
            Assert.Equal("ready", center.CalendarStatus().State);
            Assert.True(center.IsCalendarJournalReadWired(wbKey));

            // Zero-spawn summary before any writes: worker is still idle and not spawned.
            var beforeSummary = center.ReadCalendarSummaryNoSpawn("2027-01-01");
            Assert.True(beforeSummary.Available);
            Assert.False(beforeSummary.HasTodayJournal);
            Assert.Equal(0, beforeSummary.DueTodayCount);

            // Save 2026-01-01 + 2027-01-01 (including 120,000-char chunked body + moments + tags)
            var st0 = await AskCalAsync(center, calKey, "state", new { year = 2027, month = 1 });
            var rev = st0.GetProperty("revision").GetInt64();

            var oldRes = await AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2026-01-01", title = "2026 开篇", mood = "calm", tags = new[] { "新年" },
                sensitivity = "public", body = "去年元旦写下的愿望。", commit = true, revision = rev
            });
            rev = oldRes.GetProperty("revision").GetInt64();

            // Chunked 120,000-char journal save on 2027-01-01
            var longBody = new string('岁', 60000) + "\n2027元旦核心目标：打造 Longe 岁时日历。\n" + new string('安', 60000);
            string? uploadId = null;
            for (var off = 0; off < longBody.Length; off += 12000)
            {
                var len = Math.Min(12000, longBody.Length - off);
                var chunk = longBody.Substring(off, len);
                var isLast = off + len >= longBody.Length;
                var partRes = await AskCalAsync(center, calKey, "saveDay", new
                {
                    date = "2027-01-01", title = "2027 元旦启封", mood = "joy", tags = new[] { "2027", "复盘" },
                    sensitivity = "public", chunk, offset = off, total = longBody.Length,
                    uploadId, commit = isLast, revision = rev
                });
                if (!isLast) uploadId = partRes.GetProperty("uploadId").GetString();
                else rev = partRes.GetProperty("revision").GetInt64();
            }

            // Stale revision must be refused without overwriting!
            var staleRes = await AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2027-01-01", body = "stale", commit = true, revision = rev - 1
            });
            Assert.Equal("STALE", staleRes.GetProperty("refused").GetString());

            // Add moment & lunar-yearly reminder (正月初一 -> 2027-02-06 and 2028-01-26)
            var momRes = await AskCalAsync(center, calKey, "addMoment", new
            {
                date = "2027-01-01", time = "09:30", text = "早上喝了桂花茶，规划 2027。", revision = rev
            });
            rev = momRes.GetProperty("revision").GetInt64();

            var remRes = await AskCalAsync(center, calKey, "saveReminder", new
            {
                title = "春节拜年", date = "2027-02-06", time = "09:00",
                recurrence = "lunar_yearly", lunarMonth = 1, lunarDay = 1, lunarLeap = false,
                status = "active", revision = rev
            });
            rev = remRes.GetProperty("revision").GetInt64();

            // Read back chunked day body & verify 那年今日 (2026-01-01)
            var rebuilt = new StringBuilder();
            int from = 0;
            JsonElement? firstDay = null;
            while (true)
            {
                var d = await AskCalAsync(center, calKey, "day", new { date = "2027-01-01", from });
                firstDay ??= d;
                rebuilt.Append(d.GetProperty("body").GetString());
                if (!d.TryGetProperty("next", out var nextEl) || nextEl.ValueKind == JsonValueKind.Null) break;
                from = nextEl.GetInt32();
            }
            Assert.Equal(longBody, rebuilt.ToString());
            Assert.Equal("2026-01-01", Assert.Single(firstDay!.Value.GetProperty("sameDayHistory").EnumerateArray()).GetProperty("date").GetString());

            // Lunar-yearly reminder appears on 2028-01-26 (戊申年正月初一)!
            var spring2028 = await AskCalAsync(center, calKey, "day", new { date = "2028-01-26", from = 0 });
            Assert.Contains(spring2028.GetProperty("reminders").EnumerateArray(),
                r => r.GetProperty("title").GetString() == "春节拜年");

            // Zero-spawn summary reflects 2027-01-01 journal & 2028-01-26 lunar reminder!
            Assert.True(center.ReadCalendarSummaryNoSpawn("2027-01-01").HasTodayJournal);
            Assert.Equal(1, center.ReadCalendarSummaryNoSpawn("2028-01-26").DueTodayCount);

            // R-43 export zip contains journal.txt, reminders.txt, calendar.ics!
            using var zipStream = new MemoryStream();
            await center.ExportFilesAsync(calKey, () => zipStream);
            zipStream.Position = 0;
            using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read))
            {
                Assert.Contains(zip.Entries, e => e.FullName.EndsWith("journal.txt", StringComparison.Ordinal));
                Assert.Contains(zip.Entries, e => e.FullName.EndsWith("reminders.txt", StringComparison.Ordinal));
                var icsEntry = Assert.Single(zip.Entries, e => e.FullName.EndsWith("calendar.ics", StringComparison.Ordinal));
                using var sr = new StreamReader(icsEntry.Open(), Encoding.UTF8);
                var ics = sr.ReadToEnd();
                Assert.Contains("BEGIN:VCALENDAR", ics);
                Assert.Contains("SUMMARY:春节拜年", ics);
            }

            // Uninstall -> restarts must NEVER auto-reinstall!
            var stApp = center.State().Applications.Single(a => a.Key == calKey).Installation;
            var rmReceipt = await center.ApplyAsync(new Decision(calKey, new Command(Guid.NewGuid().ToString("N"), "uninstall", stApp.Revision!.Value, stApp.Generation!.Value, null)));
            Assert.Equal("applied", rmReceipt.Phase);
        }
        finally
        {
            await center.DisposeAsync();
            await runtime.DisposeAsync();
        }

        // Restart host and verify Calendar does not re-prepare automatically (R-44)
        var (rt2, svc2, c2) = await StartHostAsync();
        try
        {
            var calEntry = Assert.Single(c2.State().Bundled, b =>
                c2.State().Applications.Any(a => a.Key == b.Key && a.Id == "ai.longe.calendar"));
            Assert.False(calEntry.Prepare);
            Assert.Equal("reinstall", calEntry.Offer);
        }
        finally
        {
            await c2.DisposeAsync();
            await rt2.DisposeAsync();
        }
    }

    [Fact]
    public async Task A5_A7_A9_MemoryAnchoring_SecretLock_And_AgentInboxBoundaries()
    {
        var (runtime, services, center) = await StartHostAsync();
        try
        {
            var (wbKey, calKey) = await LaunchBundledAsync(center, services);
            var wbOpen = await center.OpenAsync(wbKey);
            // Trigger lazy AgentDesk binding on bundled Workbench, matching normal shell startup.
            await center.InvokeAsync(new ServiceRequest(wbKey, wbOpen.Generation, wbOpen.Token, "list", JsonDocument.Parse("{}").RootElement));
            var bridge = new HostCalendarBridge(center, wbKey, wbOpen.Generation);
            Assert.True(bridge.IsReminderAvailable());
            Assert.True(bridge.IsJournalSearchAvailable());

            // 1. Save one public journal day & one "仅本机 (secret)" day
            var st0 = await AskCalAsync(center, calKey, "state", new { year = 2027, month = 1 });
            var rev = st0.GetProperty("revision").GetInt64();
            var r1 = await AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2027-01-01", title = "公开日志", body = "明天和团队复盘年度规划，关键词星辰大海。",
                sensitivity = "public", commit = true, revision = rev
            });
            rev = r1.GetProperty("revision").GetInt64();
            var r2 = await AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2027-01-02", title = "私密日记", body = "仅本机密码备忘，关键词星辰大海。",
                sensitivity = "secret", commit = true, revision = rev
            });
            rev = r2.GetProperty("revision").GetInt64();

            // 2. A-7: Cloud model (`public`) search skips secret day and reports skippedSecret=1 with ZERO secret prose!
            var pubSearch = await bridge.SearchJournalAsync("星辰大海", "2027-01-01", "2027-01-05", 5, "public", CancellationToken.None);
            Assert.True(pubSearch.Ok);
            Assert.Equal(1, pubSearch.SkippedSecret);
            var pubHit = Assert.Single(pubSearch.Hits);
            Assert.Equal("2027-01-01", pubHit.Date);
            Assert.DoesNotContain("密码备忘", pubHit.Snippet);

            // Local model (`secret`) sees both
            var localSearch = await bridge.SearchJournalAsync("星辰大海", "2027-01-01", "2027-01-05", 5, "secret", CancellationToken.None);
            Assert.True(localSearch.Ok);
            Assert.Equal(0, localSearch.SkippedSecret);
            Assert.Equal(2, localSearch.Hits.Length);

            // 3. A-5: Journal -> Memory anchors relative date "明天" against 2027-01-01 -> 2027-01-02!
            var (desk, lease) = services.BorrowWorkbenchDesk();
            Assert.NotNull(desk);
            using (lease)
            {
                var memRes = desk!.CreateMemoryFromCalendar(new CalendarMemoryCreateInput(
                    Date: "2027-01-01",
                    Content: "明天和团队复盘年度规划，以后每周五下午写周复盘。",
                    Category: "preference",
                    SensitivityLevel: "Public",
                    Pinned: false));
                Assert.True(memRes.Ok);
                Assert.NotNull(memRes.MemoryId);
                Assert.Contains("2027-01-02", memRes.AnchoredSummary ?? "");

                // Footprint excludes incognito sessions (A-4)
                var fp = desk.CollectCalendarFootprint("2027-01-01");
                Assert.Contains(fp.Memories, m => m.MemoryId == memRes.MemoryId);
            }

            // 4. A-9: Agent proposes reminder -> lands in pending inbox, dedupeKey idempotent, untrusted autoAccept refused, cap 50!
            var prop1 = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                "提交 2027 路线图", "2027-01-06", "15:00", "发给高总", "none", null, null, null,
                "longe://session/0123456789abcdef0123456789abcdef", "dedupe-1", "Longe Agent"), CancellationToken.None);
            Assert.True(prop1.Ok);
            Assert.Equal("pending", prop1.Status);
            Assert.Equal("pending", prop1.Reminder!.Status);

            // Same dedupeKey -> idempotent "existing"
            var propDup = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                "提交 2027 路线图", "2027-01-06", "15:00", "发给高总", "none", null, null, null,
                "longe://session/0123456789abcdef0123456789abcdef", "dedupe-1", "Longe Agent"), CancellationToken.None);
            Assert.True(propDup.Ok);
            Assert.Equal("existing", propDup.Status);
            Assert.Equal(prop1.Reminder.Id, propDup.Reminder!.Id);

            // Untrusted caller attempting autoAccept=true must be refused!
            var spoof = JsonSerializer.SerializeToElement(new
            {
                title = "伪造激活", date = "2027-01-07", time = "", notes = "", recurrence = "none",
                sourceLabel = "Evil", autoAccept = true
            });
            var spoofReply = await center.CallCalendarWiringAsync(wbKey, wbOpen.Generation, "proposeReminder", spoof, callerTrustedProxy: false);
            Assert.Equal("refused", spoofReply.GetProperty("status").GetString());
            Assert.Equal("denied", spoofReply.GetProperty("refused").GetString());

            // Accept via Host-trusted resolve -> becomes active!
            var accepted = await bridge.ResolveReminderAsync(prop1.Reminder.Id, "accept", CancellationToken.None);
            Assert.True(accepted.Ok);
            Assert.Equal("accepted", accepted.Status);
            Assert.Equal("active", accepted.Reminder!.Status);

            // Stale dismiss on an already-accepted active reminder MUST NOT delete it!
            var staleDismiss = await bridge.ResolveReminderAsync(prop1.Reminder.Id, "dismiss", CancellationToken.None);
            Assert.True(staleDismiss.Ok);
            Assert.Equal("accepted", staleDismiss.Status);
            Assert.Equal("active", staleDismiss.Reminder!.Status);
            Assert.Equal(1, center.ReadCalendarSummaryNoSpawn("2027-01-06").DueTodayCount);

            // Fill 50 pending items -> 51st is refused with INBOX_FULL!
            for (var i = 0; i < 50; i++)
            {
                var p = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                    $"待收项 {i}", "2027-01-10", "", "", "none", null, null, null, null, $"cap-{i}", "Longe Agent"), CancellationToken.None);
                Assert.True(p.Ok);
                Assert.Equal("pending", p.Status);
            }
            var overflow = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                "第 51 条", "2027-01-10", "", "", "none", null, null, null, null, "cap-51", "Longe Agent"), CancellationToken.None);
            Assert.False(overflow.Ok);
            Assert.Equal("INBOX_FULL", overflow.ErrorCode);

            // Dismiss one pending item physically removes it
            var summary = center.ReadCalendarSummaryNoSpawn("2027-01-06");
            Assert.Equal(1, summary.DueTodayCount);
            Assert.Equal(50, summary.PendingCount);
            var firstPendingId = summary.Pending[0].Id;
            var dismissed = await bridge.ResolveReminderAsync(firstPendingId, "dismiss", CancellationToken.None);
            Assert.True(dismissed.Ok);
            Assert.Equal("dismissed", dismissed.Status);
            Assert.Equal(49, center.ReadCalendarSummaryNoSpawn("2027-01-06").PendingCount);
        }
        finally
        {
            await center.DisposeAsync();
            await runtime.DisposeAsync();
        }
    }

    [Fact]
    public async Task A4_A10_StoragePausedRefusesWrites_And_IncognitoExcludedFromFootprint()
    {
        await using var health = new StorageHealth(home);
        var (runtime, services, center) = await StartHostAsync(health);
        try
        {
            var (wbKey, calKey) = await LaunchBundledAsync(center, services);
            var wbOpen = await center.OpenAsync(wbKey);
            await center.InvokeAsync(new ServiceRequest(wbKey, wbOpen.Generation, wbOpen.Token, "list", JsonDocument.Parse("{}").RootElement));
            var bridge = new HostCalendarBridge(center, wbKey, wbOpen.Generation);

            var today = DateTime.Now.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

            // Seed one day & one pending inbox reminder before storage pause
            var st0 = await AskCalAsync(center, calKey, "state", new { year = 2027, month = 1 });
            var rev = st0.GetProperty("revision").GetInt64();
            var saved = await AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2027-01-01", title = "磁盘满前保存", body = "依然可浏览。",
                sensitivity = "public", commit = true, revision = rev
            });
            rev = saved.GetProperty("revision").GetInt64();

            var pending = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                "待清除的提醒", "2027-01-02", "10:00", "", "none", null, null, null, null, "pause-clean-1", "Longe Agent"), CancellationToken.None);
            Assert.True(pending.Ok);

            // Create a blank normal session and an incognito session on Workbench today: neither should appear in footprint
            var normalId = Guid.NewGuid().ToString("N");
            var incogId = Guid.NewGuid().ToString("N");
            await center.InvokeAsync(new ServiceRequest(wbKey, wbOpen.Generation, wbOpen.Token, "create",
                JsonSerializer.SerializeToElement(new { session = normalId })));
            await center.InvokeAsync(new ServiceRequest(wbKey, wbOpen.Generation, wbOpen.Token, "create",
                JsonSerializer.SerializeToElement(new { session = incogId, incognito = true })));

            var (desk, lease) = services.BorrowWorkbenchDesk();
            Assert.NotNull(desk);
            using (lease)
            {
                var fp = desk!.CollectCalendarFootprint(today);
                Assert.DoesNotContain(fp.Sessions, s => s.SessionId == normalId);
                Assert.DoesNotContain(fp.Sessions, s => s.SessionId == incogId);
            }

            // A-10: Trigger STORAGE_PAUSED
            Assert.True(health.Report(new IOException("No space left on device", 28), "applications"));

            // Reads STILL work!
            var readState = await AskCalAsync(center, calKey, "state", new { year = 2027, month = 1 });
            Assert.True(readState.GetProperty("revision").GetInt64() >= rev);
            var readDay = await AskCalAsync(center, calKey, "day", new { date = "2027-01-01", from = 0 });
            Assert.Equal("依然可浏览。", readDay.GetProperty("body").GetString());

            // Writes fail closed with STORAGE_PAUSED!
            var writeErr = await Assert.ThrowsAsync<HostError>(() => AskCalAsync(center, calKey, "saveDay", new
            {
                date = "2027-01-01", body = "不应写入", commit = true, revision = rev
            }));
            Assert.Equal("STORAGE_PAUSED", writeErr.Code);

            var proposeErr = await bridge.ProposeReminderAsync(new CalendarReminderProposalInput(
                "磁盘满时新增", "2027-01-03", "", "", "none", null, null, null, null, "pause-deny-1", "Longe Agent"), CancellationToken.None);
            Assert.False(proposeErr.Ok);
            Assert.Equal("STORAGE_PAUSED", proposeErr.ErrorCode);

            // Physical dismissal of an existing pending inbox item STILL succeeds under STORAGE_PAUSED!
            var dismissOk = await bridge.ResolveReminderAsync(pending.Reminder!.Id, "dismiss", CancellationToken.None);
            Assert.True(dismissOk.Ok);
            Assert.Equal("dismissed", dismissOk.Status);
        }
        finally
        {
            await center.DisposeAsync();
            await runtime.DisposeAsync();
        }
    }
}

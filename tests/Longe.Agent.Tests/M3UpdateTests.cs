using System.Security.Cryptography;
using Longe.Agent;

namespace Longe.Agent.Tests;

// S-22 / R-14 / R-62 (#47). Independent skill & tutorial package updates, fault injection,
// rollback, old-task basis pinning, reading progress retention, asset preservation, and
// monotonic tool revocation.
public sealed class M3UpdateTests
{
    private static string MakeDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), $"longe-m3-upd-{Guid.NewGuid():N}");
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static void SafeDelete(string dir)
    {
        if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
    }

    [Fact]
    public void S22_IndependentSkillAndTutorialUpdatesPreserveTaskBasisAndProgressAcrossRestart()
    {
        var dir = MakeDir();
        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var pub = signer.ExportSubjectPublicKeyInfo();
        try
        {
            var skillV1 = M3UpdateService.BuildBundledSkillPackage(signer, "0.2.0");
            var tutV1 = M3UpdateService.BuildBuiltinTutorialPackage("1.0.0");
            var assets = new ProtectedAssetDigests("custom-a", "tasks-a", "exercises-a", "decisions-a");

            var svc = new M3UpdateService(dir, pub, initialSkill: skillV1, initialTutorial: tutV1);
            svc.RecordBaselineAssets(assets);
            svc.SetReadingProgress("terms", 0.45);
            svc.SetReadingProgress("lesson", 0.80);

            var taskA = svc.StartTask("task-a", "旧任务甲", "semantics/v1", ["terms", "lesson"], "旧结果已记录");

            // Update ONLY skill -> tutorial stays 1.0.0, progress untouched.
            var skillV2 = M3UpdateService.BuildBundledSkillPackage(signer, "0.2.1", extraNote: "修订说明");
            var resSkill = svc.ApplySkillUpdate(skillV2, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Activate, resSkill.Outcome);
            Assert.Equal("0.2.1", resSkill.ActiveVersion);
            Assert.True(resSkill.AssetsUnchanged);
            Assert.False(resSkill.RequiresDesktopRestart);

            var taskB = svc.StartTask("task-b", "新任务乙", "semantics/v1", ["terms", "lesson"], "新结果已记录");
            Assert.Equal("0.2.1", taskB.SkillVersion);
            Assert.NotEqual(taskA.SkillDigest, taskB.SkillDigest);

            // Update ONLY tutorial -> no desktop restart, reading progress retained by stable chapter ID.
            var tutV2 = M3UpdateService.BuildBuiltinTutorialPackage("1.1.0",
                extraChapterId: "method-transfer", extraChapterTitle: "方法迁移");
            var resTut = svc.ApplyTutorialUpdate(tutV2, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Activate, resTut.Outcome);
            Assert.Equal("1.1.0", resTut.ActiveVersion);
            Assert.False(resTut.RequiresDesktopRestart);
            Assert.Equal(0.45, resTut.RetainedProgress["terms"]);
            Assert.Equal(0.80, resTut.RetainedProgress["lesson"]);
            Assert.Empty(resTut.DroppedProgressChapters);

            // Simulated restart: create fresh service instance over same storeDir.
            var restarted = new M3UpdateService(dir, pub);
            var reportA = restarted.ResolveTask("task-a");
            var reportB = restarted.ResolveTask("task-b");
            Assert.Equal(TaskBasisStatus.ExactArchived, reportA.SkillStatus);
            Assert.Equal(TaskBasisStatus.ExactArchived, reportA.TutorialStatus);
            Assert.Equal("0.2.0", reportA.SkillVersion);
            Assert.Equal(taskA.SkillDigest, reportA.SkillDigest);
            Assert.False(reportA.SilentlySwapped);
            Assert.False(reportA.RerunTriggered);
            Assert.False(reportA.Resent);
            Assert.Equal(TaskBasisStatus.ExactActive, reportB.SkillStatus);
            Assert.Equal(TaskBasisStatus.ExactArchived, reportB.TutorialStatus);

            // Delete archived old skill -> explicit missingGap without silent swap or rerun.
            restarted.RemoveArchivedVersion(PackageKind.Skill, "0.2.0");
            var gapReport = restarted.ResolveTask("task-a");
            Assert.Equal(TaskBasisStatus.MissingGap, gapReport.SkillStatus);
            Assert.Contains("缺少原版本", gapReport.Message);
            Assert.False(gapReport.SilentlySwapped);
            Assert.False(gapReport.RerunTriggered);
            Assert.False(gapReport.Resent);
            Assert.True(restarted.CheckAssetsUnchanged(assets));
        }
        finally { SafeDelete(dir); }
    }

    [Fact]
    public void S22_AllFaultInjectionsRejectOrRollbackAndPermissionEscalationRequiresSeparateConfirm()
    {
        var dir = MakeDir();
        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var rogue = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var pub = signer.ExportSubjectPublicKeyInfo();
        try
        {
            var skillV1 = M3UpdateService.BuildBundledSkillPackage(signer, "0.2.0", requiredTools: ["read_file"]);
            var tutV1 = M3UpdateService.BuildBuiltinTutorialPackage("1.0.0");
            var assets = new ProtectedAssetDigests("c", "t", "e", "d");
            var svc = new M3UpdateService(dir, pub, initialSkill: skillV1, initialTutorial: tutV1);
            svc.RecordBaselineAssets(assets);

            // 1. User rejects diff -> keeps old version.
            var validSkill = M3UpdateService.BuildBundledSkillPackage(signer, "0.2.1");
            Assert.Equal(M3UpdateOutcome.Reject, svc.ApplySkillUpdate(validSkill, userAccepted: false, currentAssets: assets).Outcome);
            Assert.Equal("0.2.0", svc.ResolveTaskOrNullFallback(skillV1.Version));

            // 2. Added permission / egress requires separate confirmation.
            var permSkill = M3UpdateService.BuildBundledSkillPackage(signer, "0.3.0",
                addedPermissions: ["project.write"], addedEgress: ["https://example.invalid"]);
            var awaitConfirm = svc.ApplySkillUpdate(permSkill, userAccepted: true, confirmPermissionEscalation: false, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.AwaitPermissionConfirm, awaitConfirm.Outcome);
            Assert.Equal("0.2.0", awaitConfirm.ActiveVersion);

            // 3. Bad signature (rogue signer).
            var rogueSkill = M3UpdateService.BuildBundledSkillPackage(rogue, "0.4.0");
            var badSig = svc.ApplySkillUpdate(rogueSkill, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Reject, badSig.Outcome);
            Assert.Equal("BAD_SIGNATURE", badSig.ErrorCode);
            Assert.Equal("0.2.0", badSig.ActiveVersion);

            // 4. Digest mismatch.
            var tampered = validSkill with
            {
                Files = validSkill.Files.Select((f, i) => i == 0 ? f with { Content = f.Content + "x" } : f).ToArray()
            };
            tampered = tampered with { Signature = M3UpdateService.SignSkillPackage(signer, tampered) };
            var badDigest = svc.ApplySkillUpdate(tampered, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Reject, badDigest.Outcome);
            Assert.Equal("DIGEST_MISMATCH", badDigest.ErrorCode);

            // 5. Incompatible format / unsupported tool.
            var badFmt = M3UpdateService.BuildBundledSkillPackage(signer, "0.5.0", semanticFormat: "longe-semantics/99");
            Assert.Equal("FORMAT_INCOMPATIBLE", svc.ApplySkillUpdate(badFmt, userAccepted: true, currentAssets: assets).ErrorCode);

            // 6. Missing image & broken anchor link in tutorial.
            var badAsset = M3UpdateService.BuildBuiltinTutorialPackage("1.1.0", includeBrokenAsset: true);
            var assetRes = svc.ApplyTutorialUpdate(badAsset, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Reject, assetRes.Outcome);
            Assert.Equal("ASSET_BROKEN", assetRes.ErrorCode);
            Assert.Equal("1.0.0", assetRes.ActiveVersion);

            // 7. Eight-cell meeting-room grid mutant (strict > drops 0->10:00 and 10->10:10).
            var badGrid = M3UpdateService.BuildBuiltinTutorialPackage("1.2.0",
                meetingGrid: new M3MeetingGridSpec([9, 10], []));
            var gridRes = svc.ApplyTutorialUpdate(badGrid, userAccepted: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Reject, gridRes.Outcome);
            Assert.Equal("GRID_MISMATCH", gridRes.ErrorCode);
            Assert.Equal("1.0.0", gridRes.ActiveVersion);

            // 8. Switch interrupted -> rollback to previous usable version.
            var interrupted = svc.ApplySkillUpdate(validSkill, userAccepted: true, interruptSwitch: true, currentAssets: assets);
            Assert.Equal(M3UpdateOutcome.Rollback, interrupted.Outcome);
            Assert.Equal("SWITCH_INTERRUPTED", interrupted.ErrorCode);
            Assert.Equal("0.2.0", interrupted.ActiveVersion);

            // 9. Successful upgrade, revoke tool, rollback to old version -> permission stays false!
            Assert.Equal(M3UpdateOutcome.Activate, svc.ApplySkillUpdate(validSkill, userAccepted: true, currentAssets: assets).Outcome);
            Assert.True(svc.IsToolEffectivelyAllowed("read_file"));
            svc.SetToolAuthorization("read_file", granted: false);
            Assert.False(svc.IsToolEffectivelyAllowed("read_file"));
            svc.RollbackSkillTo("0.2.0");
            Assert.False(svc.IsToolEffectivelyAllowed("read_file"));
            Assert.True(svc.CheckAssetsUnchanged(assets));
        }
        finally { SafeDelete(dir); }
    }
}

file static class M3UpdateTestExtensions
{
    public static string ResolveTaskOrNullFallback(this M3UpdateService svc, string fallback) =>
        svc.Snapshot().GetType().GetProperty("activeSkill")!.GetValue(svc.Snapshot())!
            .GetType().GetProperty("Version")!.GetValue(
                svc.Snapshot().GetType().GetProperty("activeSkill")!.GetValue(svc.Snapshot())!)!.ToString() ?? fallback;
}

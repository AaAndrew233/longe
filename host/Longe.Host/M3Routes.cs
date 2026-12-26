using System.Security.Cryptography;
using Longe.Agent;
using Longe.Core;
using Longe.LocalStorage;

namespace Longe.Host;

// S-22 (#47) and S-28 (#46). Trusted Host UI routes only (X-Longe-Client: ui + loopback session auth).
internal static class M3Routes
{
    internal sealed record TransferIdInput(string TransferId);
    internal sealed record TransferRejectInput(string TransferId, string CandidateId, string? Reason = null);
    internal sealed record TransferRecomputeInput(string TransferId, string CandidateId, string Content);
    internal sealed record ProgressInput(string ChapterId, double Progress);
    internal sealed record ToolAuthInput(string ToolName, bool Granted);
    internal sealed record StartTaskInput(string TaskId, string Label, string SemanticBaseline, string[]? Chapters = null, string? RecordedResult = null);
    internal sealed record RollbackInput(string Version);
    internal sealed record RemoveArchiveInput(PackageKind Kind, string Version);
    internal sealed record SkillApplyInput(M3SkillPackage Candidate, bool UserAccepted, bool ConfirmPermissionEscalation = false, bool InterruptSwitch = false, ProtectedAssetDigests? CurrentAssets = null);
    internal sealed record TutorialApplyInput(M3TutorialPackage Candidate, bool UserAccepted, bool ConfirmPermissionEscalation = false, bool InterruptSwitch = false, ProtectedAssetDigests? CurrentAssets = null);
    internal sealed record SampleCandidateInput(string Kind, string Scenario);

    private static void RequireUi(HttpRequest request)
    {
        if (request.Headers["X-Longe-Client"] != "ui")
            throw new HostError("DENIED", 403);
    }

    private static ECDsa LoadOrCreateDevPublisherKey(string storeDir)
    {
        var keyFile = Path.Combine(storeDir, "dev-publisher.p256.pk8");
        var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        if (LocalPathProbe.InspectKind(keyFile) == LocalPathEntryKind.RegularFile)
        {
            var identity = OwnerOnlyPath.CaptureFile(keyFile, false);
            using var stream = RegularFileReader.OpenRead(keyFile);
            OwnerOnlyPath.ValidateFile(stream, identity, false);
            var raw = new byte[(int)stream.Length];
            stream.ReadExactly(raw);
            key.ImportPkcs8PrivateKey(raw, out _);
            return key;
        }
        var pkcs8 = key.ExportPkcs8PrivateKey();
        AtomicFile.WriteAsync(keyFile, (s, ct) => s.WriteAsync(pkcs8, ct),
            AtomicFilePermissions.OwnerOnly, AtomicFileTargetExpectation.Missing).AsTask().GetAwaiter().GetResult();
        return key;
    }

    internal static void Map(WebApplication app, string home, TimeProvider? clock = null)
    {
        var transfer = new M3TransferService(clock);
        var pkgDir = Path.Combine(home, "m3-packages");
        OwnerOnlyPath.EnsureDirectory(pkgDir);
        using var publisher = LoadOrCreateDevPublisherKey(pkgDir);
        var pubKey = publisher.ExportSubjectPublicKeyInfo();
        var pkcs8 = publisher.ExportPkcs8PrivateKey();
        var initSkill = M3UpdateService.BuildBundledSkillPackage(publisher, "0.2.0");
        var initTutorial = M3UpdateService.BuildBuiltinTutorialPackage("1.0.0");
        var updates = new M3UpdateService(pkgDir, pubKey,
            initialSkill: initSkill, initialTutorial: initTutorial, clock: clock);

        // --- S-28 / R-61 (#46): Transfer from offline lesson to project ---
        app.MapPost("/api/m3/transfer/preview", (TransferPreviewRequest input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.Preview(input));
        });
        app.MapGet("/api/m3/transfer/{transferId}", (string transferId, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.Get(transferId));
        });
        app.MapPost("/api/m3/transfer/meaning", (TransferIdInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.DefineMeaning(input.TransferId));
        });
        app.MapPost("/api/m3/transfer/plan", (TransferIdInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.AcceptPlan(input.TransferId));
        });
        app.MapPost("/api/m3/transfer/approve", (TransferApproveRequest input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.ApproveCandidate(input));
        });
        app.MapPost("/api/m3/transfer/reject", (TransferRejectInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.RejectCandidate(input.TransferId, input.CandidateId, input.Reason ?? ""));
        });
        app.MapPost("/api/m3/transfer/recompute", (TransferRecomputeInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.RecomputeCandidate(input.TransferId, input.CandidateId, input.Content));
        });
        app.MapPost("/api/m3/transfer/verify", (TransferIdInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.RunVerification(input.TransferId));
        });
        app.MapPost("/api/m3/transfer/revoke", (TransferIdInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.Revoke(input.TransferId));
        });
        app.MapPost("/api/m3/transfer/cancel", (TransferIdInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(transfer.Cancel(input.TransferId));
        });

        // --- S-22 / R-14 / R-62 (#47): Independent skill & tutorial package updates ---
        app.MapGet("/api/m3/packages", (HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/progress", (ProgressInput input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.SetReadingProgress(input.ChapterId, input.Progress);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/tool", (ToolAuthInput input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.SetToolAuthorization(input.ToolName, input.Granted);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/task", (StartTaskInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.StartTask(input.TaskId, input.Label, input.SemanticBaseline,
                input.Chapters, input.RecordedResult ?? "已记录原始结果"));
        });
        app.MapGet("/api/m3/packages/task/{taskId}", (string taskId, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.ResolveTask(taskId));
        });
        app.MapPost("/api/m3/packages/assets", (ProtectedAssetDigests input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.RecordBaselineAssets(input);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/archive/remove", (RemoveArchiveInput input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.RemoveArchivedVersion(input.Kind, input.Version);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/skill/preview", (M3SkillPackage input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.PreviewSkillUpdate(input));
        });
        app.MapPost("/api/m3/packages/skill/apply", (SkillApplyInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.ApplySkillUpdate(input.Candidate, input.UserAccepted,
                input.ConfirmPermissionEscalation, input.InterruptSwitch, input.CurrentAssets));
        });
        app.MapPost("/api/m3/packages/skill/rollback", (RollbackInput input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.RollbackSkillTo(input.Version);
            return Results.Json(updates.Snapshot());
        });
        app.MapPost("/api/m3/packages/tutorial/preview", (M3TutorialPackage input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.PreviewTutorialUpdate(input));
        });
        app.MapPost("/api/m3/packages/tutorial/apply", (TutorialApplyInput input, HttpRequest request) =>
        {
            RequireUi(request);
            return Results.Json(updates.ApplyTutorialUpdate(input.Candidate, input.UserAccepted,
                input.ConfirmPermissionEscalation, input.InterruptSwitch, input.CurrentAssets));
        });
        app.MapPost("/api/m3/packages/tutorial/rollback", (RollbackInput input, HttpRequest request) =>
        {
            RequireUi(request);
            updates.RollbackTutorialTo(input.Version);
            return Results.Json(updates.Snapshot());
        });
        // Local dev rehearsal helper: synthesizes signed valid or fault-injected candidates on demand
        // without shipping any key inside the repository.
        app.MapPost("/api/m3/packages/sample", (SampleCandidateInput input, HttpRequest request) =>
        {
            RequireUi(request);
            using var signer = ECDsa.Create();
            signer.ImportPkcs8PrivateKey(pkcs8, out _);
            if (input.Kind == "skill")
            {
                return input.Scenario switch
                {
                    "valid" => Results.Json(M3UpdateService.BuildBundledSkillPackage(signer, "0.2.1",
                        extraNote: "本地演练：更新说明，无新增权限。")),
                    "new_perm" => Results.Json(M3UpdateService.BuildBundledSkillPackage(signer, "0.3.0",
                        addedPermissions: ["project.write"], addedEgress: ["https://example.invalid/check"])),
                    "bad_signature" => Results.Json(M3UpdateService.BuildBundledSkillPackage(signer, "0.2.9") with
                    {
                        Signature = Convert.ToBase64String(new byte[64])
                    }),
                    "bad_digest" => Results.Json(BuildTamperedDigestSkill(signer)),
                    "bad_format" => Results.Json(M3UpdateService.BuildBundledSkillPackage(signer, "0.9.0",
                        semanticFormat: "longe-semantics/99")),
                    _ => LocalServer.Error("BAD_INPUT", 400)
                };
            }
            if (input.Kind == "tutorial")
            {
                return input.Scenario switch
                {
                    "valid" => Results.Json(M3UpdateService.BuildBuiltinTutorialPackage("1.1.0",
                        extraChapterId: "transfer-tips", extraChapterTitle: "方法迁移提示")),
                    "bad_asset" => Results.Json(M3UpdateService.BuildBuiltinTutorialPackage("1.1.1",
                        includeBrokenAsset: true)),
                    "bad_grid" => Results.Json(M3UpdateService.BuildBuiltinTutorialPackage("1.1.2",
                        meetingGrid: new M3MeetingGridSpec([9, 10], [10]))), // strict > mutant misses 0->10:00
                    "bad_source" => Results.Json(M3UpdateService.BuildBuiltinTutorialPackage("1.1.3",
                        source: "https://untrusted.invalid/tutorial")),
                    _ => LocalServer.Error("BAD_INPUT", 400)
                };
            }
            return LocalServer.Error("BAD_INPUT", 400);
        });
    }

    private static M3SkillPackage BuildTamperedDigestSkill(ECDsa signer)
    {
        var valid = M3UpdateService.BuildBundledSkillPackage(signer, "0.2.8");
        var tamperedFiles = valid.Files.Select((f, i) =>
            i == 0 ? f with { Content = f.Content + "\n被篡改正文" } : f).ToArray();
        var tampered = valid with { Files = tamperedFiles };
        return tampered with { Signature = M3UpdateService.SignSkillPackage(signer, tampered) };
    }
}

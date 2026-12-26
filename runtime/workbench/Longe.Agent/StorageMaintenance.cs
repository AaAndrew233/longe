using Longe.LocalStorage;

namespace Longe.Agent;

// D-86 (#160). Trusted Host-only runtime maintenance snapshots and safe archived-attachment erasure.
// Never exposed through Invoke() / /api/service / /api/authority so signed pages and Agents have zero access.
public sealed record StorageLiveSession(
    string SessionId,
    string Title,
    bool Archived,
    bool ReadOnly,
    bool Busy,
    bool Tutorial,
    string[] DraftAttachmentIds,
    string[] SentAttachmentIds,
    StorageAttachmentEntry[] SentAttachments,
    string[] LiveArtifactIds,
    string[] AllArtifactIds,
    bool Damaged=false,
    string[]? CompanionFiles=null);

public sealed record StorageAttachmentEntry(string Id,string Name,long Size);

public sealed record StorageLiveState(
    string StoreDirectory,
    string[] ActiveSessionIds,
    string[] LiveUploadAttachmentIds,
    StorageLiveSession[] Sessions);

internal sealed record WorktreeChoiceInput(string Session,long Expected,string Choice);

public sealed partial class AgentDesk
{
    // Issue #280. Read-only, non-blocking-bounded snapshot of opaque in-flight task/job IDs
    // for host.lifecycle quit attribution only. Never exposes prompts, titles or paths.
    public string[] SnapshotInFlightTaskIds()
    {
        var entered = false;
        try
        {
            Monitor.TryEnter(sync, TimeSpan.FromMilliseconds(200), ref entered);
            if (!entered || deskState == DeskState.Disposed) return [];
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var job in active.Values)
                if (!string.IsNullOrEmpty(job.Id)) ids.Add(job.Id);
            foreach (var review in activeColdReviews.Values)
                if (!string.IsNullOrEmpty(review.ReviewId)) ids.Add(review.ReviewId);
            foreach (var verify in activeHostVerifies.Values)
                if (!string.IsNullOrEmpty(verify.RunId)) ids.Add(verify.RunId);
            return ids.Count == 0 ? [] : [.. ids.Order(StringComparer.Ordinal)];
        }
        finally
        {
            if (entered) Monitor.Exit(sync);
        }
    }

    private readonly ManagedWorktreeStore managedWorktrees;

    public ManagedWorktreeStore ManagedWorktrees=>managedWorktrees;

    public void RegisterManagedWorktree(ManagedWorktreeEntry entry)=>managedWorktrees.Upsert(entry,persist:true);

    public IReadOnlyList<string> ActiveToolDirectories()
    {
        lock (sync)
        {
            if (closed) return [];
            return active.Values
                .Select(j=>j.Project?.Root)
                .Where(p=>!string.IsNullOrWhiteSpace(p))
                .Select(p=>p!)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
        }
    }

    // The original .events workspace never changes. A choice is scoped to exactly one
    // session, and expires when that session is archived again or access is withdrawn.
    private bool ChoseParent(Conversation s,ManagedWorktreeEntry entry) =>
        entry.ParentConsentSessions?.TryGetValue(s.Id,out var accepted)==true &&
        accepted>0 && accepted<=s.Seq &&
        !s.Events.Any(e=>e.Seq>accepted && e.Item.Kind is "archive" or "revoke");

    private ManagedWorktreeEntry? NeedsWorktreeChoice(Conversation s)
    {
        if (s.Workspace.Length==0 || !workspaces.ContainsKey((s.Workspace,false))) return null;
        var wt=managedWorktrees.FindByWorkspace(s.Workspace);
        return wt?.CleanedAt!=null && !ChoseParent(s,wt) ? wt : null;
    }

    private bool TryResolveManagedWorktree(Conversation s,out string root,out string effectiveWorkspace)
    {
        root="";
        effectiveWorkspace="";
        var wt=managedWorktrees.FindByWorkspace(s.Workspace);
        if (wt==null) return false;
        if (!workspaces.ContainsKey((s.Workspace,false))) throw new DeskError("FOLDER");
        if (ChoseParent(s,wt))
        {
            root=WorktreeAutoCleanup.Normalize(wt.ParentRootPath);
            effectiveWorkspace=wt.ParentWorkspaceId;
        }
        else if (wt.CleanedAt!=null) throw new DeskError("WORKTREE_CLEANED");
        else if (wt.EffectiveWorkspaceId!=null)
        {
            root=WorktreeAutoCleanup.Normalize(wt.WorktreePath);
            effectiveWorkspace=wt.EffectiveWorkspaceId;
        }
        else return false;
        if (!WorktreeAutoCleanup.TrustedRoot(root,effectiveWorkspace)) throw new DeskError("FOLDER");
        return true;
    }

    private object WorktreePreview(SessionInput input)
    {
        var s=log.Read(Wire.RequireId(input.Session));
        if (s.ReadOnly || s.Archived) throw new DeskError("READ_ONLY");
        var wt=NeedsWorktreeChoice(s) ?? throw new DeskError("STALE");
        return new {s.Seq,parentWorkspace=wt.ParentWorkspaceId,parentRoot=wt.ParentRootPath,branch=wt.BranchName};
    }

    private object ChooseWorktreeResume(WorktreeChoiceInput input)
    {
        var s=log.Read(Wire.RequireId(input.Session));
        Fresh(s,input.Expected);
        if (s.ReadOnly || s.Archived) throw new DeskError("READ_ONLY");
        if (s.Busy || IsSessionBusy(s.Id)) throw new DeskError("BUSY");
        var wt=NeedsWorktreeChoice(s) ?? throw new DeskError("STALE");
        if (!WorktreeAutoCleanup.TrustedRoot(wt.ParentRootPath,wt.ParentWorkspaceId)) throw new DeskError("FOLDER");
        switch (input.Choice)
        {
            case "rebuild":
                if (!WorktreeAutoCleanup.RebuildFromBranch(wt,managedWorktrees))
                    throw new DeskError("WORKTREE_REBUILD_FAILED");
                var rebuilt=managedWorktrees.FindByWorkspace(s.Workspace)!;
                Remember(rebuilt.EffectiveWorkspaceId ?? rebuilt.WorkspaceId,WorktreeAutoCleanup.Normalize(rebuilt.WorktreePath));
                return new {ok=true,choice="rebuild",branch=rebuilt.BranchName,path=rebuilt.WorktreePath};
            case "parent":
                var consent=new Dictionary<string,long>(wt.ParentConsentSessions ?? [],StringComparer.Ordinal) {[s.Id]=s.Seq};
                managedWorktrees.Upsert(wt with {ParentConsentSessions=consent});
                return new {ok=true,choice="parent",parentWorkspace=wt.ParentWorkspaceId};
            default:
                throw new DeskError("BAD_INPUT");
        }
    }

    public WorktreeEvaluation[] ScanManagedWorktrees(
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        DateTimeOffset? now=null,
        IGitWorktreeRunner? runner=null)
    {
        WorktreeEvaluationContext ctx;
        ManagedWorktreeEntry[] entries;
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            entries=managedWorktrees.Load().ToArray();
            if (entries.Length==0) return [];
            ctx=BuildWorktreeContextLocked(activeTerminalFolders,quietPeriod,now ?? Now);
        }
        return entries.Select(e=>WorktreeAutoCleanup.Evaluate(e,ctx,runner)).ToArray();
    }

    public WorktreeCleanOutcome CleanManagedWorktree(
        string workspaceId,
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        bool persistMetadata=true,
        DateTimeOffset? now=null,
        IGitWorktreeRunner? runner=null)
    {
        WorktreeEvaluationContext ctx;
        ManagedWorktreeEntry? entry;
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            entry=managedWorktrees.FindByWorkspace(workspaceId);
            if (entry==null)
                return new(workspaceId,"","",false,true,WorktreeBlockReason.NotManaged,0,"未找到托管工作树登记。",[]);
            ctx=BuildWorktreeContextLocked(activeTerminalFolders,quietPeriod,now ?? Now);
            // Keep new work, restores, and changes to this binding out of the removal window.
            return WorktreeAutoCleanup.CleanOne(entry,ctx,managedWorktrees,runner,persistMetadata);
        }
    }

    private WorktreeEvaluationContext BuildWorktreeContextLocked(
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        DateTimeOffset now)
    {
        var activeIds=active.Keys
            .Concat(activeColdReviews.Keys)
            .Concat(activeHostVerifies.Keys)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var toolFolders=active.Values
            .Select(j=>j.Project?.Root)
            .Where(p=>!string.IsNullOrWhiteSpace(p))
            .Select(p=>p!)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var list=new List<WorktreeSessionSnapshot>();
        var anyDamaged=false;
        foreach (var id in log.List())
        {
            try
            {
                var s=log.Read(id);
                var last=s.Events.Count>0 ? s.Events[^1].Time : now;
                list.Add(new(s.Id,s.Workspace,s.Archived,s.Busy || IsSessionBusy(s.Id),last));
            }
            catch
            {
                anyDamaged=true;
            }
        }
        return new WorktreeEvaluationContext(now,quietPeriod,list,activeIds,activeTerminalFolders,toolFolders,anyDamaged);
    }

    public static WorktreeEvaluation[] ScanManagedWorktreesOffline(
        string storeDirectory,
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        IReadOnlyList<string>? owners=null,
        DateTimeOffset? now=null,
        IGitWorktreeRunner? runner=null)
    {
        var store=new ManagedWorktreeStore(storeDirectory);
        var entries=store.Load();
        if (entries.Count==0) return [];
        var ctx=BuildWorktreeContextOffline(storeDirectory,activeTerminalFolders,quietPeriod,owners,now ?? DateTimeOffset.UtcNow);
        return entries.Select(e=>WorktreeAutoCleanup.Evaluate(e,ctx,runner)).ToArray();
    }

    public static WorktreeCleanOutcome CleanManagedWorktreeOffline(
        string storeDirectory,
        string workspaceId,
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        bool persistMetadata=true,
        IReadOnlyList<string>? owners=null,
        DateTimeOffset? now=null,
        IGitWorktreeRunner? runner=null)
    {
        var store=new ManagedWorktreeStore(storeDirectory);
        var entry=store.FindByWorkspace(workspaceId);
        if (entry==null)
            return new(workspaceId,"","",false,true,WorktreeBlockReason.NotManaged,0,"未找到托管工作树登记。",[]);
        var ctx=BuildWorktreeContextOffline(storeDirectory,activeTerminalFolders,quietPeriod,owners,now ?? DateTimeOffset.UtcNow);
        return WorktreeAutoCleanup.CleanOne(entry,ctx,store,runner,persistMetadata);
    }

    private static WorktreeEvaluationContext BuildWorktreeContextOffline(
        string storeDirectory,
        IReadOnlyCollection<string> activeTerminalFolders,
        TimeSpan quietPeriod,
        IReadOnlyList<string>? owners,
        DateTimeOffset now)
    {
        var list=new List<WorktreeSessionSnapshot>();
        var anyDamaged=false;
        if (Directory.Exists(storeDirectory))
        {
            var identity=owners is {Count:>0} ? owners[0] : "offline";
            using var reader=new Journal(storeDirectory,identity,TimeProvider.System,owners);
            foreach (var id in reader.List())
            {
                try
                {
                    var s=reader.Read(id);
                    var last=s.Events.Count>0 ? s.Events[^1].Time : now;
                    list.Add(new(s.Id,s.Workspace,s.Archived,s.Busy,last));
                }
                catch
                {
                    anyDamaged=true;
                }
            }
        }
        return new WorktreeEvaluationContext(now,quietPeriod,list,[],activeTerminalFolders,[],anyDamaged);
    }

    public StorageLiveState InspectLiveStorage()
    {
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            var activeIds=active.Keys
                .Concat(activeColdReviews.Keys)
                .Concat(activeHostVerifies.Keys)
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            var uploadIds=uploads.Keys.ToArray();
            var list=new List<StorageLiveSession>();
            foreach (var id in log.List())
            {
                try
                {
                    var s=log.Read(id);
                    list.Add(ProjectLiveSession(s,IsSessionBusy(id),log.DirectoryPath));
                }
                catch (Exception ex) when (ex is DeskError or IOException or UnauthorizedAccessException)
                {
                    // An unreadable session is busy and damaged: its artifacts stay, and since its attachment
                    // references cannot be read, no attachment anywhere counts as unreferenced (see StorageCleaner).
                    list.Add(new StorageLiveSession(id,"（已受损会话）",false,true,true,false,[],[],[],[],[],Damaged:true));
                }
            }
            return new StorageLiveState(log.DirectoryPath,activeIds,uploadIds,[..list]);
        }
    }

    public void CleanArtifact(string artifactId)
    {
        lock (sync)
        {
            if (closed) throw new DeskError("DENIED");
            // The in-memory output cache is bounded and ReadOutput checks IsCleaned before serving it,
            // so there is no need to re-read every journal here under the desk lock.
            artifacts.MarkCleaned(artifactId);
        }
    }

    // D-39, D-86 (#160). Trusted Host-only erasure of an archived session's attachment bytes.
    // Re-verifies under lock that the attachment is NOT used by any active job, live draft/upload,
    // or non-archived fork/branch. Returns false (safely skipped) if live references changed.
    public bool EraseArchivedAttachment(string sessionId,string attachmentId)
    {
        lock (sync)
        {
            if (closed) return false;
            binding.Space.RequireChange();
            var s=log.Read(Wire.RequireId(sessionId));
            if (!s.Archived || s.ReadOnly || s.Busy || IsSessionBusy(s.Id)) return false;
            var stamp=Sent(s).FirstOrDefault(f=>f.Id==attachmentId);
            if (stamp==null) return false;
            if (IsErased(stamp.Id)) return false;
            if (uploads.ContainsKey(stamp.Id)) return false;
            // Re-verify across ALL sessions: never erase if any unarchived session or any live draft/active job refers to it.
            foreach (var otherId in log.List())
            {
                Conversation other;
                try { other=log.Read(otherId); }
                catch { return false; }
                if (other.DraftFiles.Any(f=>f.Id==stamp.Id)) return false;
                if ((!other.Archived || other.Busy || IsSessionBusy(other.Id)) &&
                    Sent(other).Any(f=>f.Id==stamp.Id))
                    return false;
            }
            log.Own();
            var path=AttachmentFile(stamp.Id);
            if (LocalPathProbe.InspectKind(path)!=LocalPathEntryKind.RegularFile) return false;
            OwnerOnlyPath.EnsureDirectory(Path.GetDirectoryName(path)!);
            // D-39 order: replace content bytes first, then append journal erasure record.
            Wire.Write(path,[]);
            erasedIds.Add(stamp.Id);
            log.Append(s,new Note("erased","已删除附件「"+stamp.Name+"」的内容",Attachments:[stamp]));
            return true;
        }
    }

    private static StorageLiveSession ProjectLiveSession(Conversation s,bool isActive,string directoryPath)
    {
        var revokeSeq=Math.Max(s.Origin?.RedactedThrough ?? 0,
            s.Events.LastOrDefault(e=>e.Item.Kind=="revoke")?.Seq ?? 0);
        var sent=Sent(s).GroupBy(f=>f.Id,StringComparer.Ordinal).Select(g=>g.First()).ToArray();
        var liveArtifacts=s.Events
            .Where(e=>e.Seq>revokeSeq && e.Item.Artifacts is {Length:>0})
            .SelectMany(e=>e.Item.Artifacts!)
            .Select(a=>a.ArtifactId)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var allArtifacts=s.Events
            .Where(e=>e.Item.Artifacts is {Length:>0})
            .SelectMany(e=>e.Item.Artifacts!)
            .Select(a=>a.ArtifactId)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var companion=File.Exists(Path.Combine(directoryPath,ActiveWorkSidecar.FileName(s.Id)))
            ? new[]{ActiveWorkSidecar.FileName(s.Id)} : Array.Empty<string>();
        return new StorageLiveSession(
            s.Id,
            s.ListTitle,
            s.Archived,
            s.ReadOnly,
            isActive || s.Busy,
            s.Tutorial,
            s.DraftFiles.Select(f=>f.Id).Distinct(StringComparer.Ordinal).ToArray(),
            sent.Select(f=>f.Id).ToArray(),
            sent.Select(f=>new StorageAttachmentEntry(f.Id,f.Name,f.Size)).ToArray(),
            liveArtifacts,
            allArtifacts,
            CompanionFiles:companion);
    }

    // Read-only fallback when the workbench AgentDesk is not currently bound in Host memory.
    public static StorageLiveState InspectStoreOffline(string storeDirectory,IReadOnlyList<string>? owners=null)
    {
        if (!Directory.Exists(storeDirectory))
            return new StorageLiveState(storeDirectory,[],[],[]);
        var identity=owners is {Count:>0} ? owners[0] : "offline";
        using var reader=new Journal(storeDirectory,identity,TimeProvider.System,owners);
        var list=new List<StorageLiveSession>();
        foreach (var id in reader.List())
        {
            try
            {
                    var s=reader.Read(id);
                    list.Add(ProjectLiveSession(s,false,storeDirectory));
            }
            catch
            {
                list.Add(new StorageLiveSession(id,"（已受损会话）",false,true,true,false,[],[],[],[],[],Damaged:true));
            }
        }
        return new StorageLiveState(storeDirectory,[],[],[..list]);
    }

    public static void CleanArtifactOffline(string storeDirectory,string artifactId,IReadOnlyList<string>? owners=null)
    {
        var identity=owners is {Count:>0} ? owners[0] : "offline";
        var store=new ArtifactStore(Path.Combine(storeDirectory,"artifacts"),identity,owners);
        store.MarkCleaned(artifactId);
    }

    public static bool EraseArchivedAttachmentOffline(string storeDirectory,string sessionId,string attachmentId,
        IReadOnlyList<string>? owners=null)
    {
        var identity=owners is {Count:>0} ? owners[0] : "offline";
        using var journal=new Journal(storeDirectory,identity,TimeProvider.System,owners);
        var s=journal.Read(Wire.RequireId(sessionId));
        if (!s.Archived || s.ReadOnly || s.Busy) return false;
        var stamp=Sent(s).FirstOrDefault(f=>f.Id==attachmentId);
        if (stamp==null) return false;
        var path=Path.Combine(storeDirectory,"attachments",Wire.RequireId(attachmentId)+".bin");
        if (LocalPathProbe.InspectKind(path)!=LocalPathEntryKind.RegularFile) return false;
        if (new FileInfo(path).Length==0) return false;
        foreach (var otherId in journal.List())
        {
            Conversation other;
            try { other=journal.Read(otherId); }
            catch { return false; }
            if (other.DraftFiles.Any(f=>f.Id==stamp.Id)) return false;
            if ((!other.Archived || other.Busy) && Sent(other).Any(f=>f.Id==stamp.Id)) return false;
        }
        journal.Own();
        OwnerOnlyPath.EnsureDirectory(Path.GetDirectoryName(path)!);
        Wire.Write(path,[]);
        journal.Append(s,new Note("erased","已删除附件「"+stamp.Name+"」的内容",Attachments:[stamp]));
        return true;
    }
}

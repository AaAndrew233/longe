using System.Text.Json;

namespace Longe.Agent;

// Collaboration CR-24..CR-29 · D-105 · #234.
// AgentDesk composition for TaskBoard: pre-authorized dispatch, session live CAS readout,
// managed Worktree registration (#230), and human follow-up / terminal turn hooks.
public sealed partial class AgentDesk : ITaskBoardHostAdapter
{
    private TaskBoardEngine? taskBoard;
    private TaskBoardEngine Board => taskBoard ??= new TaskBoardEngine(
        log.DirectoryPath, log.Own, binding.Space, this, worktreeAllocator: taskBoardWorktrees, clock: time, debounceDelay: taskBoardDebounce);

    internal ITaskBoardWorktreeAllocator? TaskBoardWorktrees { get => taskBoardWorktrees; set => taskBoardWorktrees = value; }
    private ITaskBoardWorktreeAllocator? taskBoardWorktrees;
    private TimeSpan? taskBoardDebounce;
    internal TimeSpan? TaskBoardDebounce { get => taskBoardDebounce; set => taskBoardDebounce = value; }

    private object TaskBoardInvoke(TaskBoardInput input)
    {
        if (string.IsNullOrWhiteSpace(input.Action)) throw new DeskError("BAD_INPUT");
        // Untrusted channel can never alter pre-authorized model/access/project settings.
        if (string.Equals(input.Action, "configureAuth", StringComparison.OrdinalIgnoreCase))
            throw new DeskError("DENIED");
        if (string.Equals(input.Actor, "agent", StringComparison.OrdinalIgnoreCase) &&
            input.Action is "moveCard" or "agentMove" or "startCard")
            throw new DeskError("ROLE_DENIED");

        return input.Action switch
        {
            "snapshot" => ToBoardDto(Board.Snapshot()),
            "createCard" => ToBoardDto(Board.CreateCard(
                input.ExpectedBoardRevision ?? throw new DeskError("BAD_INPUT"),
                input.Title ?? "",
                input.Body)),
            "updateCard" => ToBoardDto(Board.UpdateCard(
                input.ExpectedBoardRevision ?? throw new DeskError("BAD_INPUT"),
                input.CardId ?? "",
                input.ExpectedCardRevision ?? throw new DeskError("BAD_INPUT"),
                input.Title ?? "",
                input.Body)),
            "deleteCard" => ToBoardDto(Board.DeleteCard(
                input.ExpectedBoardRevision ?? throw new DeskError("BAD_INPUT"),
                input.CardId ?? "",
                input.ExpectedCardRevision ?? throw new DeskError("BAD_INPUT"))),
            "startCard" => ToBoardDto(Board.StartCard(
                input.ExpectedBoardRevision,
                input.CardId ?? "",
                input.ExpectedCardRevision ?? throw new DeskError("BAD_INPUT"))),
            "moveCard" => ToBoardDto(Board.MoveCard(
                input.ExpectedBoardRevision,
                input.CardId ?? "",
                input.ExpectedCardRevision ?? throw new DeskError("BAD_INPUT"),
                ParseBoardColumn(input.TargetColumn))),
            "agentMove" => RejectAgentMove(input.CardId, ParseBoardColumn(input.TargetColumn)),
            "processDue" => ProcessDueAndSnapshot(),
            _ => throw new DeskError("BAD_INPUT")
        };
    }

    private object TaskBoardAuthInvoke(TaskBoardAuthInput input)
    {
        if (!projectTools && input.AccessMode != AccessMode.Plan && !string.IsNullOrEmpty(input.ProjectRoot))
            throw new DeskError("DENIED");
        return ToBoardDto(Board.ConfigureAuth(input));
    }

    private object RejectAgentMove(string? cardId, TaskBoardColumn target)
    {
        _ = Board.AgentAttemptMove(cardId ?? "", target);
        throw new DeskError("ROLE_DENIED");
    }

    private object ProcessDueAndSnapshot()
    {
        Board.ProcessDueDebounces();
        return ToBoardDto(Board.Snapshot());
    }

    private static TaskBoardColumn ParseBoardColumn(string? raw) => (raw ?? "").ToLowerInvariant() switch
    {
        "todo" => TaskBoardColumn.Todo,
        "doing" => TaskBoardColumn.Doing,
        "review" => TaskBoardColumn.Review,
        "done" => TaskBoardColumn.Done,
        _ => throw new DeskError("BAD_INPUT")
    };

    private object ToBoardDto(TaskBoardSnapshot snap) => new
    {
        boardRevision = snap.BoardRevision,
        broken = snap.Broken,
        auth = new
        {
            modelId = snap.Auth.ModelId,
            effort = snap.Auth.Effort,
            externalConfirmed = snap.Auth.ExternalConfirmed,
            accessMode = snap.Auth.AccessMode,
            allowFullAccess = snap.Auth.AllowFullAccess,
            projectRoot = snap.Auth.ProjectRoot,
            projectWorkspaceId = snap.Auth.ProjectWorkspaceId,
            requestedParallel = snap.Auth.RequestedParallel,
            configuredByOwner = snap.Auth.ConfiguredByOwner,
            configuredAt = snap.Auth.ConfiguredAt
        },
        availableModels = AllModels()
            .Where(m => m is not LocalAgent)
            .Select(m => new
            {
                id = m.Profile.Id,
                label = m switch { RouteModel r => r.Descriptor.Name, GroupModel g => g.Profile.Label, _ => m.Profile.Label },
                external = m.Profile.External
            }).ToArray(),
        effectiveParallel = snap.EffectiveParallel,
        serialDegradeReason = snap.SerialDegradeReason,
        doingCount = snap.DoingCount,
        debounceMs = snap.DebounceMs,
        cards = snap.Cards.Select(c => new
        {
            id = c.Id,
            title = c.Title,
            body = c.Body,
            column = c.Column.ToString().ToLowerInvariant(),
            revision = c.Revision,
            order = c.Order,
            dispatching = c.Dispatching,
            hasActiveSession = c.HasActiveSession,
            sessionId = c.SessionId,
            worktreeWorkspaceId = c.WorktreeWorkspaceId,
            worktreePath = c.WorktreePath,
            worktreeBranch = c.WorktreeBranch,
            pendingReviewSeq = c.PendingReviewSeq,
            pendingReviewDueAt = c.PendingReviewDueAt,
            needsYou = c.NeedsYou,
            anomaly = c.Anomaly,
            anomalyCode = c.AnomalyCode,
            lastReply = c.LastReply,
            errorReceipt = c.ErrorReceipt,
            lastErrorCode = c.LastErrorCode,
            lastErrorMessage = c.LastErrorMessage,
            createdAt = c.CreatedAt,
            updatedAt = c.UpdatedAt
        }).ToArray()
    };

    TaskBoardAuthCheck ITaskBoardHostAdapter.ValidatePreauth(TaskBoardAuthConfig config)
    {
        if (!config.ConfiguredByOwner)
            return new(false, false, "PREAUTH_REQUIRED", "请先在受信看板设置中预授权模型目的地与访问权限。");
        if (config.AccessMode == AccessMode.Full && !config.AllowFullAccess)
            return new(false, true, "SILENT_FULL_ACCESS_DENIED", "禁止静默赋予完全访问权限，请在受信设置中显式确认。");
        if (string.IsNullOrWhiteSpace(config.ModelId))
            return new(false, false, "MODEL", "请先在受信看板设置中选择模型。");
        var model = Resolve(config.ModelId);
        if (model == null)
            return new(false, false, "MODEL", "预授权的模型当前不可用，请重新选择。");
        if (model.Profile.External && !config.ExternalConfirmed)
            return new(false, false, "NO_ROUTE", "外部模型须先在受信看板设置中显式确认外发范围。");
        if (!string.IsNullOrEmpty(config.ProjectRoot))
        {
            try { _ = ProjectFile.RootPath(config.ProjectRoot); }
            catch (DeskError) { return new(false, false, "FOLDER", "预授权的项目目录已不存在或无权访问。"); }
        }
        return new(true, false);
    }

    TaskBoardStartResult ITaskBoardHostAdapter.StartSession(
        TaskBoardCardRecord card,
        TaskBoardAuthConfig config,
        string? effectiveRoot,
        string? effectiveWorkspaceId,
        string prompt)
    {
        try
        {
            var model = Resolve(config.ModelId) ?? throw new DeskError("MODEL");
            if (model.Profile.External && !config.ExternalConfirmed)
                throw new DeskError("NO_ROUTE");
            if (config.AccessMode == AccessMode.Full && !config.AllowFullAccess)
                throw new DeskError("SILENT_FULL_ACCESS_DENIED");
            if (string.IsNullOrWhiteSpace(prompt))
                throw new DeskError("BAD_INPUT");

            var sessionId = Wire.Id();
            var s = log.Create(sessionId, tutorial: false, project: null, incognito: false);

            if (!string.IsNullOrEmpty(effectiveRoot) && !string.IsNullOrEmpty(effectiveWorkspaceId))
            {
                var canonicalRoot = ProjectFile.RootPath(effectiveRoot);
                var actualWsId = WorktreeAutoCleanup.ComputeWorkspaceId(canonicalRoot);
                if (!string.Equals(actualWsId, effectiveWorkspaceId, StringComparison.Ordinal))
                    throw new DeskError("FOLDER");
                log.Append(s, new Note("project", Workspace: actualWsId, Project: Path.GetFileName(canonicalRoot)));
                Remember(actualWsId, canonicalRoot);
            }

            var effort = config.Effort ?? "";
            log.Append(s, new Note("route", "任务看板预授权模型：" + model.Profile.Label, Model: config.ModelId, References: [], Effort: effort));
            var view = new Access(s.Workspace, s.Model, s.Seq);
            view.BeginRoute(s.Workspace, s.Model, model.Profile.External && config.ExternalConfirmed, s.Seq);
            access[s.Id] = view;

            if (config.AccessMode != s.Mode)
            {
                var (code, label) = ProjectTools.AccessMeta(config.AccessMode);
                log.Append(s, new Note("access", "任务看板预授权访问权限：" + label, Code: code));
                view.BumpRevision();
            }

            if (!string.IsNullOrWhiteSpace(card.Title))
                log.Append(s, new Note("rename", BoardContextFence.ClipRunes(card.Title, 128)));

            var draftVersion = s.DraftVersion + 1;
            log.Append(s, new Note("draft", prompt, DraftVersion: draftVersion));

            var submission = new Submission(
                Session: s.Id,
                Request: Wire.Id(),
                Expected: s.Seq,
                DraftVersion: s.DraftVersion,
                Revision: view.Grant.Revision,
                Model: s.Model,
                Text: prompt);
            Submit(submission, retire: false, library: null, notes: null);
            return new(true, SessionId: s.Id);
        }
        catch (DeskError ex)
        {
            return new(false, ErrorCode: ex.Code, ErrorMessage: "派发失败：" + ex.Code);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or ArgumentException)
        {
            return new(false, ErrorCode: "STORAGE", ErrorMessage: "派发失败，本地存储异常。");
        }
    }

    TaskBoardSessionLive ITaskBoardHostAdapter.ReadSession(string sessionId)
    {
        if (!Wire.ValidId(sessionId) || !log.Exists(sessionId))
            return new(false, -1, false, null);
        try
        {
            var s = log.Read(sessionId);
            var running = s.Busy || active.ContainsKey(s.Id);
            var lastReply = s.OwnEvents.LastOrDefault(e => e.Item.Kind == "answer")?.Item.Text;
            return new(true, s.Seq, running, lastReply);
        }
        catch (DeskError)
        {
            return new(false, -1, false, null);
        }
    }

    void ITaskBoardHostAdapter.RegisterWorktree(ManagedWorktreeEntry entry) =>
        managedWorktrees.Upsert(entry, persist: true);

    private void NotifyTaskBoardPhase(string sessionId, JobState next, string? code, long headSeq)
    {
        if (taskBoard == null && !File.Exists(Path.Combine(log.DirectoryPath, TaskBoardEngine.FileName)))
            return;
        switch (next)
        {
            case JobState.Waiting:
                Board.OnSessionBlocked(sessionId);
                break;
            case JobState.Running:
                Board.OnSessionResumed(sessionId);
                break;
            case JobState.Completed:
                if (code == "NEEDS_INPUT")
                    Board.OnSessionBlocked(sessionId);
                else if (code == "STEP_LIMIT")
                    Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.StepLimit, headSeq, code);
                else if (code == "BUDGET")
                    Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.BudgetLimit, headSeq, code);
                else if (code == "ROLLBACK_UNVERIFIED")
                    Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.Failed, headSeq, code);
                else
                    Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.Completed, headSeq);
                break;
            case JobState.Failed:
                Board.OnSessionTurnEnded(sessionId,
                    code == "STEP_LIMIT" ? TaskBoardTurnEnd.StepLimit :
                    code == "BUDGET" ? TaskBoardTurnEnd.BudgetLimit :
                    TaskBoardTurnEnd.Failed,
                    headSeq, code);
                break;
            case JobState.Stopped:
                Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.Stopped, headSeq, code);
                break;
            case JobState.Interrupted:
                Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.Interrupted, headSeq, code);
                break;
            case JobState.Declined:
                Board.OnSessionTurnEnded(sessionId, TaskBoardTurnEnd.Declined, headSeq, code);
                break;
        }
    }

    private void NotifyTaskBoardFollowUp(string sessionId)
    {
        if (taskBoard == null && !File.Exists(Path.Combine(log.DirectoryPath, TaskBoardEngine.FileName)))
            return;
        Board.OnHumanFollowUp(sessionId);
    }
}

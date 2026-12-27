using System.Text.Json;
using Longe.Core;
using Longe.Host;
using Longe.Terminal;

// S-48. bash and fish start this briefly on Ctrl+G. It opens no listener, reads no profile,
// and must run before any production guard so LONGE_DEV_HOME / DOTNET_ENVIRONMENT in a user's
// .zshrc never breaks terminal smart completion (R-64).
if (args is ["_", "suggest", var directory])
    return await SuggestionClient.RunAsync(directory, Console.OpenStandardInput(), Console.OpenStandardOutput());

// Never fall back to the developer profile on a malformed shell launch.
var productionMode = args.Any(arg => arg is "--production" or "--shell-pipe" or "--pipe-out" or "--pipe-in" or "--entry");
ShellPipe? shellPipe = null;
FileStream? lease = null;

try
{
    string home;
    int port;
    LocalAccess access;
    var readOnlyMissingAppsEntry = false;

    if (productionMode)
    {
        var (verdict, options) = ProductionGuards.ParseProductionArgs(args);
        if (!verdict.Allowed || options is null)
        {
            Console.Error.WriteLine("Local Host unavailable: " + verdict.Code);
            return 1;
        }

        // Immediately set FD_CLOEXEC on both pipe FDs before starting anything (R-62 / workbench R-23).
        shellPipe = new ShellPipe(options.PipeOutFd, options.PipeInFd, ownsFds: true);
        var trust = MacHostTrust.Check();
        if (!trust.Allowed)
        {
            Console.Error.WriteLine("Local Host unavailable: " + trust.Code);
            return 1;
        }
        home = ProductionProfile.DefaultHome();

        try
        {
            if (ProductionProfile.ExistsAtPath(home))
            {
                lease = ProductionProfile.Acquire(home);
            }
            else if (options.Entry == "home")
            {
                ProductionProfile.InitializeIfAbsentForHome(home);
                lease = ProductionProfile.Acquire(home);
            }
            else
            {
                // R-61 / A-34: --apps never creates a profile or preinstalls the workbench.
                readOnlyMissingAppsEntry = true;
            }
        }
        catch (ProductionProfileException pex)
        {
            await WriteStartupErrorAsync(shellPipe, pex.Code, pex.ReadOnly, pex.Message);
            Console.Error.WriteLine("Local Host unavailable: " + pex.Code);
            return 1;
        }

        port = 0; // System-assigned loopback port; never pinned, never written to disk (R-61).
        access = new LocalAccess(TimeProvider.System);
    }
    else
    {
        home = DevelopmentProfile.Home();
        lease = DevelopmentProfile.Acquire(home);
        port = DevelopmentProfile.Port(home);
        access = new LocalAccess(home, TimeProvider.System);
    }

    if (readOnlyMissingAppsEntry)
    {
        // R-61. No profile handle, storage probe, disk observer, auto-cleanup or picker. Another
        // process may create the real profile after our check. This window never joins its lease.
        await using var empty = LocalServer.Create(access, port);
        empty.Use(async (context, next) =>
        {
            var request = context.Request;
            if (request.Path.StartsWithSegments("/api") &&
                !HttpMethods.IsGet(request.Method) &&
                !string.Equals(request.Path.Value?.TrimEnd('/'), "/api/session", StringComparison.OrdinalIgnoreCase))
            {
                await LocalServer.Error("READ_ONLY", 403).ExecuteAsync(context);
                return;
            }
            await next(context);
        });
        empty.MapGet("/api/state", () => Results.Json(new CenterView("management", [],
            new RuntimeView(true, 0, 0, 0, 0, [], []), false, "READ_ONLY", new LaunchPlan(null, "management"), [], [])));
        empty.MapGet("/api/preferences", () => Results.Json(new ShellPreferences(false, 0)));
        empty.MapGet("/api/rail", () => Results.Json(new RailView("project", "updated", "hide", [], [], 0)));
        empty.MapGet("/api/rail/groups", () => Results.Json(new RailGroupView([], 0)));
        empty.MapGet("/api/remote", () => Results.Json(RemoteAccessState.Default));
        empty.MapGet("/api/developer", () => Results.Json(new DeveloperModeView(false, false, [], null)));
        empty.MapGet("/api/catalogue", () => Results.Json(Array.Empty<object>()));
        // The desk requests this when it applies preferences, before it learns
        // that this --apps window has no profile. Do not discover local agents.
        empty.MapGet("/api/shelf", () => Results.Json(Array.Empty<object>()));
        empty.MapGet("/api/storage", () => Results.Json(new StorageHealthSnapshot(StorageStatus.Unknown,
            null, null, null, "none", null, false, true, 0, 0, "READ_ONLY")));
        await LocalServer.RunWithPipeAsync(empty, access, shellPipe!, (frame, _) =>
            HandleControlRequestAsync(frame, access, null, null, null));
        return 0;
    }

    using var endpoint = productionMode ? null : new LocalEndpoint(home);
    await using var health = new StorageHealth(home);
    var lifecycle = new HostLifecycleLog(home, storage: health);
    using var lifecycleSignals = HostLifecycleSignals.Attach(lifecycle);
    lifecycle.RecordLaunch(HostLifecycleLog.ResolveLaunchReason(args, isDevelopment: !productionMode));
    var exitCode = 1;
    var serverStarted = false;
    using var exitRecord = lifecycle.DeferExit(() => (exitCode,
        exitCode == 0 ? HostLifecycleLog.ReasonExitNormal
        : serverStarted ? HostLifecycleLog.ReasonExitError : HostLifecycleLog.ReasonExitStartupFailed));
    using var rearview = new RearviewLedger(home, health);
    var bootTrail = rearview.Begin(RearviewWaypoint.HostBoot);
    try
    {
    await using var runtime = new HostRuntime();
    await runtime.StartAsync();
    var settings=new ShellSettings(home);
    var services = BuiltinServices.ForProduction(home,health,() => settings.Read().UserInstructionsDir,rearview);
    lifecycle.BindInFlightTasks(services.SnapshotInFlightTaskIds);
    services.Steward=()=>
    {
        try { return settings.Read().Steward; }
        catch (Exception ex) when (ex is HostError or IOException or JsonException or UnauthorizedAccessException) { return null; }
    };
    await using var center = new ApplicationCenter(home,runtime,services,health,rearview);
    services.RunningApps=center.RunningPackages;
    services.LibrarySource=(key,generation)=>new HostLibrarySource(center,key,generation);
    services.ResourceBridge=(userKey,userGeneration)=>new HostResourceBridge(center,userKey,userGeneration);
    center.OnPackageStopped=packageId=>
    {
        var (desk, deskLease) = services.BorrowWorkbenchDesk();
        using (deskLease) desk?.PackageStopped(packageId);
    };
    center.OnPackageGenerationChanged=(appIdentity,generation)=>
    {
        var (desk,deskLease)=services.BorrowWorkbenchDesk();
        using (deskLease) desk?.ResourceGenerationChanged(appIdentity,generation);
    };
    access.BindViewLiveness(center.IsViewLive);
    await center.StartAsync();
    rearview.Mark(bootTrail, RearviewWaypoint.HostBoot,
        center.State().View == "diagnostics" ? RearviewSlotEvent.ObserveUnknown : RearviewSlotEvent.ObserveOk);
    rearview.Finish(bootTrail);
    bootTrail = null;
    await using var terminals = new TerminalHub([Environment.ProcessPath!,
        ..Path.GetFileNameWithoutExtension(Environment.ProcessPath)=="dotnet" ? new[]{typeof(LocalServer).Assembly.Location} : []]);
    await using var cleaner=new StorageCleaner(home,health,settings,
        ()=>services.WorkbenchStore,()=>services.ActiveWorkbenchDesk,()=>services.WorkbenchOwners,
        borrowDesk:services.BorrowWorkbenchDesk,
        getActiveTerminalFolders:terminals.ActiveFolders);
    await using var app = LocalServer.Create(access,port,health,lifecycle);
    var remoteStore = new RemoteAccessStore(home, TimeProvider.System, health);
    await using var remoteTunnel = new RemoteTunnelService(remoteStore, center, TimeProvider.System);
    TerminalRoutes.Map(app,access,center,terminals,home,health);
    UsageRoutes.Map(app,center);
    WiringRoutes.Map(app,access,center);
    AppWorkerRoutes.Map(app,center);
    ReferenceRoutes.Map(app,center);
    DeskRoutes.Map(app,center);
    await using var teams = new Longe.Host.Team.TeamWorkspace(home, new Longe.Host.Team.TeamPrivateDesk(services));
    Longe.Host.Team.TeamRoutes.Map(app, teams);
    RemoteAccessRoutes.Map(app,remoteStore,remoteTunnel);

    if (shellPipe is not null)
    {
        var activePipe = shellPipe;
        ProjectPicker.BindShellPicker(async (prompt, token) =>
        {
            var result = await activePipe.RequestAsync("picker.open", new { prompt }, token);
            return result.ValueKind == JsonValueKind.Object &&
                result.TryGetProperty("folder", out var folderEl) &&
                folderEl.ValueKind == JsonValueKind.String
                ? folderEl.GetString() ?? ""
                : "";
        });
    }

    // R-6/R-9. Startup only reconciles already accepted installations. GET cannot install.
    app.MapGet("/api/state", () => Results.Json(center.State()));
    // S-26, S-27, R-28. Reading never probes or writes. Only the user's own click checks again.
    app.MapGet("/api/storage", () => Results.Json(health.Snapshot));
    app.MapPost("/api/storage/recheck", async (HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        if (!(await health.RecheckAsync()).AdmissionPaused) await center.ResumeAsync();
        return Results.Json(health.Snapshot);
    });
    app.MapGet("/api/storage/overview", () => Results.Json(cleaner.GetOverview()));
    app.MapPost("/api/storage/scan", (StorageScanInput? input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(cleaner.Scan(input));
    });
    app.MapPost("/api/storage/clean", (StorageCleanInput input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(cleaner.Execute(input));
    });
    app.MapPost("/api/storage/audit", (HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(cleaner.Audit());
    });
    // R-55 (#230). Read-only dry-run preview of Longe-managed worktrees (for ./lg worktree preview).
    app.MapGet("/api/storage/worktrees/preview", () => Results.Json(new { worktrees=cleaner.PreviewWorktrees(), dryRun=true }));
    // R-54, R-55 (#225). Read-only Rearview summary and 4-column freeze snapshot (allowed during STORAGE_PAUSED).
    app.MapGet("/api/rearview/summary", (HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED",403);
        return Results.Json(rearview.Summary());
    });
    app.MapGet("/api/rearview/freeze", (HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED",403);
        var text = rearview.ExportFreeze();
        var lines = text.Length == 0 ? 0 : text.Count(c => c == '\n');
        return Results.Json(new { text, lines, bytes = System.Text.Encoding.UTF8.GetByteCount(text) });
    });
    app.MapGet("/api/preferences", () => Results.Json(settings.Read()));
    app.MapPost("/api/preferences", (ShellPreferencesPatch input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(health.Save(() => settings.Apply(input)));
    });
    app.MapPost("/api/preferences/instructions-folder", async (HttpRequest request, CancellationToken token) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(new { folder = await ProjectPicker.RunAsync(ProjectPicker.InstructionsPrompt, token) });
    });
    var rail = new RailSettings(home);
    app.MapGet("/api/rail", () => Results.Json(rail.Read()));
    app.MapPost("/api/rail", (RailView input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(health.Save(() => rail.Save(input)));
    });
    var railGroups=new RailGroupSettings(home);
    app.MapGet("/api/rail/groups", () => Results.Json(railGroups.Read()));
    app.MapPost("/api/rail/groups", (RailGroupView input,HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"]!="ui") throw new HostError("DENIED",403);
        return Results.Json(health.Save(()=>railGroups.Save(input)));
    });
    app.MapGet("/api/catalogue", () => Results.Json(center.Catalogue()));
    app.MapGet("/api/history/{key}", async (string key) =>
        Results.Json(new { text=await center.ExportSessionsAsync(key) ?? throw new HostError("NO_DATA") }));
    app.MapPost("/api/service",async (ServiceRequest call,CancellationToken token) =>
    {
        if (call.Operation=="noteReferences") return Results.Json(await center.NoteReferencesAsync(call,token));
        if (call.Operation=="submit") return Results.Json(await center.SubmitWithReferencesAsync(call,token));
        return Results.Json(await center.InvokeAsync(call));
    });
    app.MapPost("/api/authority",async (ServiceRequest call,HttpRequest request,CancellationToken token) =>
    {
        if (request.Headers["X-Longe-Client"]!="ui" || call.Operation is "picker" or "usage") throw new HostError("DENIED",403);
        if (call.Operation=="resourceContainers") return Results.Json(await center.ResourceContainersAsync(call,token));
        return Results.Json(await center.DecideAsync(call));
    });
    app.MapPost("/api/picker", (ServiceRequest call, HttpRequest request, CancellationToken token) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return ProjectPicker.ChooseAsync(center, call, token);
    });
    app.MapGet("/api/receipt/{key}/{requestId}", (string key, string requestId) =>
        Results.Json(center.Find(key, requestId)));
    app.MapPost("/api/preview", (SignedBundle package) => Results.Json(center.Inspect(package)));
    // R-22..R-24. Developer mode and packing belong to the owner's trusted management UI only: never lg,
    // an application page, an Agent or an executor. The confirmation itself is the UI's dialog.
    app.MapGet("/api/developer", () => Results.Json(center.DeveloperState()));
    app.MapPost("/api/developer", async (DeveloperSwitch input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(await center.SwitchDeveloperModeAsync(input));
    });
    app.MapPost("/api/developer/folder", async (HttpRequest request, CancellationToken token) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        if (!center.DeveloperState().Enabled) throw new HostError("DENIED", 403);
        return Results.Json(new { folder = await ProjectPicker.RunAsync(ProjectPicker.PackPrompt, token) });
    });
    app.MapPost("/api/developer/pack", async (PackRequest input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(await center.PackAsync(input));
    });
    app.MapPost("/api/trial", (Decision input) => Results.Json(center.PrepareTrial(input)));
    app.MapPost("/api/actions", async (Decision input) => Results.Json(await center.ApplyAsync(input)));
    // R-10. Void the window's own unanswered request; never resends it.
    app.MapPost("/api/void", async (VoidRequest input) => Results.Json(await center.VoidAsync(input)));
    app.MapGet("/api/open/{key}", async (string key) => Results.Json(await center.OpenAsync(key)));
    app.MapPost("/api/call", async (AppCall input) =>
    {
        var data = await center.CallAsync(input);
        return Results.Json(new { data.Text, data.Revision });
    });
    app.MapGet("/api/export/{key}", (string key) => Results.Json(new { center.Export(key).Text }));
    app.MapGet("/api/previous", () => Results.Json(new { center.PreviousContent().Text }));

    // S-10 / R-15. Host-tracked system views. Registering metadata leaves the view pending until
    // the detached window redeems its one-time ticket and attaches; closing revokes unused tickets.
    app.MapGet("/api/views", () => Results.Json(center.Views()));
    app.MapGet("/api/views/{viewId}", (string viewId) => Results.Json(center.GetView(viewId)));
    app.MapPost("/api/views", (ViewOpenRequest input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        var view = center.RegisterView(input);
        var ticket = access.IssueForView(view.ViewId);
        if (ticket == null)
        {
            center.CloseView(view.ViewId, "ticket_limit");
            throw new HostError("UNAVAILABLE", 429);
        }
        return Results.Json(new { view, ticket });
    });
    app.MapPost("/api/views/{viewId}/attach", (string viewId, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        return Results.Json(center.AttachView(viewId));
    });
    app.MapPost("/api/views/{viewId}/close", (string viewId, ViewCloseRequest? input, HttpRequest request) =>
    {
        if (request.Headers["X-Longe-Client"] != "ui") throw new HostError("DENIED", 403);
        access.RevokeViewTickets(viewId);
        return Results.Json(center.CloseView(viewId, input?.Reason));
    });

    if (shellPipe is not null)
    {
        await LocalServer.RunWithPipeAsync(app, access, shellPipe, (frame, _) =>
            HandleControlRequestAsync(frame, access, center, services, terminals, lifecycle),
            lifecycleSignals, () => serverStarted = true);
    }
    else
    {
        await LocalServer.RunAsync(app,access,endpoint!,lifecycleSignals,() => serverStarted = true);
    }
    exitCode = 0;
    return 0;
    }
    catch
    {
        if (bootTrail != null)
        {
            rearview.Mark(bootTrail, RearviewWaypoint.HostBoot, RearviewSlotEvent.ObserveFail);
            rearview.Finish(bootTrail);
        }
        throw;
    }
}
catch (Exception ex)
{
    // Never log profile paths, arguments, credentials or user content.
    Console.Error.WriteLine("Local Host unavailable: " + ex.GetType().Name);
    return 1;
}
finally
{
    if (shellPipe is not null) await shellPipe.DisposeAsync();
    lease?.Dispose();
}

static Task WriteStartupErrorAsync(ShellPipe pipe, string code, bool readOnly, string message) =>
    pipe.SendEventAsync("startup.error", new { error = code, readOnly, message });

static Task<object?> HandleControlRequestAsync(
    PipeFrame frame,
    LocalAccess access,
    ApplicationCenter? center,
    BuiltinServices? services,
    TerminalHub? terminals,
    HostLifecycleLog? lifecycle = null)
{
    switch (frame.Method)
    {
        case "ticket.issue":
        {
            var ticket = access.Issue() ?? throw new HostError("UNAVAILABLE", 429);
            return Task.FromResult<object?>(new { ticket });
        }
        case "tasks.status":
        {
            if (services is null || center is null || terminals is null)
                return Task.FromResult<object?>(new
                {
                    activeTasks = Array.Empty<object>(), pendingOps = Array.Empty<object>(),
                    activeTerminals = Array.Empty<object>(), canQuitImmediately = true
                });
            var (desk, deskLease) = services.BorrowWorkbenchDesk();
            var activeTasks = Array.Empty<object>();
            using (deskLease)
            {
                if (desk is not null)
                {
                    activeTasks = desk.ActiveTasks()
                        .Select(t => (object)new { sessionId = t.SessionId, taskId = t.TaskId, title = t.Title, pendingKind = t.PendingKind })
                        .ToArray();
                }
            }
            var pendingOps = center.State().Applications
                .Where(a => a.Installation.Pending is not null)
                .Select(a => (object)new { key = a.Key, name = a.Name, action = a.Installation.Pending?.Action })
                .ToArray();
            var activeTerms = terminals.ActiveTerminals()
                .Select(t => (object)new { id = t.Id, shell = t.Shell, folder = t.Folder, workspace = t.Workspace })
                .ToArray();
            return Task.FromResult<object?>(new
            {
                activeTasks,
                pendingOps,
                activeTerminals = activeTerms,
                canQuitImmediately = activeTasks.Length == 0 && pendingOps.Length == 0 && activeTerms.Length == 0
            });
        }
        case "tasks.stop":
        {
            if (services is null) return Task.FromResult<object?>(new { requested = 0, remaining = 0 });
            var reason = frame.Params is { ValueKind: JsonValueKind.Object } p &&
                p.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
                ? r.GetString() ?? "SHUTDOWN"
                : "SHUTDOWN";
            var requested = 0;
            var remaining = 0;
            var (desk, deskLease) = services.BorrowWorkbenchDesk();
            using (deskLease)
            {
                if (desk is not null)
                {
                    requested = desk.RequestStopAllTasks(reason);
                    remaining = desk.ActiveTasks().Count;
                }
            }
            // D-77 / workbench R-17: report cooperative request separately from confirmed termination.
            return Task.FromResult<object?>(new { requested, remaining });
        }
        case "view.close":
        {
            if (frame.Params is not { ValueKind: JsonValueKind.Object } p ||
                !p.TryGetProperty("viewId", out var idEl) || idEl.ValueKind != JsonValueKind.String)
                throw new HostError("BAD_INPUT", 400);
            if (center is null) throw new HostError("NO_APP", 404);
            var viewId = idEl.GetString()!;
            var reason = p.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
                ? r.GetString()
                : "window_closed";
            access.RevokeViewTickets(viewId);
            return Task.FromResult<object?>(center.CloseView(viewId, reason));
        }
        case "host.shutdown":
        {
            var reason = frame.Params is { ValueKind: JsonValueKind.Object } p &&
                p.TryGetProperty("reason", out var r) && r.ValueKind == JsonValueKind.String
                ? HostLifecycleLog.NormalizeQuitReason(r.GetString())
                : HostLifecycleLog.ReasonApi;
            lifecycle?.RecordQuitRequested(reason);
            // ShellPipe stops the application after writing this response.
            return Task.FromResult<object?>(new { ok = true });
        }
        default:
            throw new HostError("DENIED", 403);
    }
}

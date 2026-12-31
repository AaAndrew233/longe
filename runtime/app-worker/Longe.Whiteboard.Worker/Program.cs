using Longe.AppWorker;
using Longe.Whiteboard.Worker;

// Bundled Whiteboard background worker running in its own process with only its private directory.
return await WorkerConnection.RunAsync((home, _) =>
{
    var store = new WhiteboardStore(home);
    return Task.FromResult<WorkerAnswer>(store.AnswerAsync);
});

using System.Text.Json;

namespace Longe.Agent;

public sealed partial class AgentDesk
{
    // Skills R-10, R-11. The signed application consent is independent of any project directory.
    // Local-agent seats, tutorial and incognito conversations never receive this port.
    private static bool CanUseSkillTools(Conversation s,IModel model,AccessGrant grant,string executor,bool write,MethodStamp? method)=>
        executor=="longe" && !s.Tutorial && !s.Incognito && !write && method==null && !s.ReadOnly && !s.Archived &&
        model is not (LocalAgent or PracticeModel) && model.Profile is { Dialogue:true,SupportsTools:true } &&
        (!model.Profile.External || grant.External);

    private LibraryLink? SkillToolLink(Conversation s,IModel model,AccessGrant grant,string executor,bool write,MethodStamp? method)=>
        CanUseSkillTools(s,model,grant,executor,write,method) && binding.LibrarySource?.Current() is {LocalAccess:true} link
            ? link : null;

    // A result queued after an earlier tool call is still in the next request. Recheck at dispatch,
    // including retries, so a disconnect/reconnect cannot deliver the old document to the model.
    private void CheckSkillDelivery(Job job)
    {
        if (job.HasSkillData && (job.SkillLink==null || job.SkillLink!=
                SkillToolLink(job.Session,job.Model,job.Grant,job.Executor,job.Write,job.Method)))
            throw new DeskError("REVOKED");
    }

    private sealed record SkillReply(string Output,string Summary,bool Failed=false,
        LocalSkillListResult? List=null,long Revision=0,SkillProposal? Proposal=null);

    private static SkillReply SkillFailure(string message,string code="STALE")=>
        new(Wire.Text(new SkillToolStatus(false,code,message)),message,true);

    private async Task<SkillReply> ExecuteSkillToolAsync(Job job,ToolCall call,string step)
    {
        var source=binding.LibrarySource;
        var link=job.SkillLink;
        lock (sync)
        {
            Check(job);
            if (source==null || link==null || link!=SkillToolLink(job.Session,job.Model,job.Grant,job.Executor,job.Write,job.Method))
                return SkillFailure("技能库接线已失效，请重新连接后再试。","REVOKED");
        }

        SkillReply result;
        try
        {
            if (call.Name==LocalSkillTools.Propose)
            {
                var draft=Contracts.Parse<SkillProposal>(call);
                const string notice="已展示技能草稿，等待用户确认导入。";
                result=job.ProposedSkill ? SkillFailure("本轮已提交技能草稿，请等待用户确认。","ALREADY_PROPOSED") :
                    new(Wire.Text(new SkillToolStatus(true,"PENDING",notice)),notice,Proposal:draft);
            }
            else if (call.Name==LocalSkillTools.List)
                result=await SkillListAsync(source,link,Contracts.Parse<LocalSkillTools.SkillListArgs>(call),job.Cancel.Token).ConfigureAwait(false);
            else
                result=await SkillReadAsync(job,source,link,Contracts.Parse<LocalSkillTools.SkillReadArgs>(call)).ConfigureAwait(false);
        }
        catch (Exception e) when (e is DeskError or InvalidDataException or JsonException or KeyNotFoundException
            or InvalidOperationException or FormatException or OverflowException or ArgumentException or TimeoutException)
        {
            // No worker messages, paths or malformed content may reach the model.
            result=SkillFailure("技能库暂时无法提供这份资料，请重新列出技能后再试。","UNAVAILABLE");
        }

        lock (sync)
        {
            Check(job);
            var permitted=CanUseSkillTools(job.Session,job.Model,job.Grant,job.Executor,job.Write,job.Method);
            var allowed=(bool)source.AtBoundary(link,sameWire=>LibrarySkillRules.DeliverReference(sameWire,!result.Failed,permitted));
            if (!allowed) return result.Failed ? result : SkillFailure("技能库接线或读取权限已变化，请重新查询。","REVOKED");
            if (result.List is { } page)
                foreach (var row in page.Skills) job.SkillReferences[(page.Source,row.Id)]=(row.Digest,result.Revision);
            if (result.Proposal is { } proposal)
            {
                // The only durable payload is the draft the user must be able to review and reject.
                binding.Space.RequireChange();
                log.Append(job.Session,new Note("skillProposed","待确认的技能草稿",job.Id,Step:step,
                    Generation:binding.Generation,SkillProposal:proposal));
                job.ProposedSkill=true;
            }
            else job.HasSkillData=true;
            return result;
        }
    }

    private static async Task<SkillReply> SkillListAsync(ILibrarySource source,LibraryLink link,
        LocalSkillTools.SkillListArgs args,CancellationToken token)
    {
        var local=args.Source=="local";
        var input=JsonSerializer.SerializeToElement(new LibraryListRequest(args.From),AgentJsonContext.Strict.LibraryListRequest);
        var reply=await source.ReadAsync(link,local ? "localList" : "list",input).WaitAsync(token).ConfigureAwait(false);
        var revision=local ? 0 : reply.GetProperty("revision").GetInt64();
        if (revision<0) throw new InvalidDataException();
        var rows=new List<LocalSkillRow>();
        var seen=new HashSet<string>(StringComparer.Ordinal);
        foreach (var row in reply.GetProperty("skills").EnumerateArray())
        {
            var id=Field(row,"id");
            var digest=Field(row,"digest");
            if (!LocalSkillTools.Hex(id) || !LocalSkillTools.Hex(digest) || !seen.Add(id)) throw new InvalidDataException();
            // Explicit projection keeps selection tickets, filesystem paths and unrelated worker fields private.
            var tools=local ? row.GetProperty("tools").EnumerateArray().Select(t=>t.GetString() ?? throw new InvalidDataException()).ToArray() : null;
            rows.Add(new(id,digest,Field(row,"name"),Field(row,"description"),tools));
        }
        var page=new LocalSkillListResult(true,false,args.Source,[..rows],Next(reply,args.From),
            local && reply.GetProperty("partial").GetBoolean());
        return new(Wire.Text(page),$"已列出 {rows.Count} 个技能"+(page.Partial ? "，部分目录未读全。" : "。"),List:page,Revision:revision);
    }

    private static async Task<SkillReply> SkillReadAsync(Job job,ILibrarySource source,LibraryLink link,
        LocalSkillTools.SkillReadArgs args)
    {
        if (!job.SkillReferences.TryGetValue((args.Source,args.Id),out var listed) || listed.Digest!=args.Digest)
            return SkillFailure("请使用本轮技能目录中的标识和摘要。");
        var local=args.Source=="local";
        var input=local ? JsonSerializer.SerializeToElement(new LocalSkillReadRequest(args.Id,args.Digest,args.From),
                AgentJsonContext.Strict.LocalSkillReadRequest) :
            JsonSerializer.SerializeToElement(new LibraryReadRequest(args.Id,args.Digest,listed.Revision,args.From),
                AgentJsonContext.Strict.LibraryReadRequest);
        var reply=await source.ReadAsync(link,local ? "localRead" : "read",input).WaitAsync(job.Cancel.Token).ConfigureAwait(false);
        // Library read checks the full-folder digest AND revision in the worker. Local read echoes the document digest.
        if (!reply.GetProperty("current").GetBoolean() || local && Field(reply,"digest")!=args.Digest)
            return SkillFailure("技能已变化或不可用，请重新查询目录。");
        var text=Field(reply,"text");
        var next=Next(reply,args.From);
        if (args.From+text.Length>DocumentLimit || Wire.Utf8.GetByteCount(text)>DocumentLimit ||
            next.HasValue && next.Value!=args.From+text.Length) throw new InvalidDataException();
        var segment=new LocalSkillReadResult(true,false,args.Source,args.Id,args.Digest,text,next);
        return new(Wire.Text(segment),next.HasValue ? "已查阅一段技能正文。" : "已查阅技能正文。");
    }
}

import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import register from "../index.js";
import { fixture } from "./card-fixture.js";

function extension() {
  const f=fixture();
  const tools: any[]=[];
  const commands=new Map<string,any>(),events=new Map<string,any>(),entries=new Map<string,any>(),messages=new Map<string,any>(),shortcuts=new Map<string,any>();
  const sent:any[]=[];
  const appended:any[]=[];
  register({
    registerTool:(tool:unknown)=>tools.push(tool),
    registerCommand:(name:string,command:unknown)=>commands.set(name,command),
    registerShortcut:(name:string,shortcut:unknown)=>shortcuts.set(name,shortcut),
    registerEntryRenderer:(name:string,renderer:unknown)=>entries.set(name,renderer),
    registerMessageRenderer:(name:string,renderer:unknown)=>messages.set(name,renderer),
    appendEntry:(name:string,data:unknown)=>appended.push({name,data}),
    sendMessage:(message:unknown,options:unknown)=>sent.push({message,options}),
    on:(name:string,handler:unknown)=>events.set(name,handler),
  } as unknown as ExtensionAPI,{createView:f.createView});
  const context=(id:string,args:unknown)=>({toolCallId:id,args,argsComplete:true,invalidate:()=>{},executionStarted:true,state:{},outputPad:0});
  const ctxAt=(cwd:string)=>({...f.ctx,cwd});
  return {...f,tool:tools[0]!,listTool:tools[1]!,tools,commands,events,entries,messages,shortcuts,sent,appended,context,ctxAt};
}
const args={title:"Question",html:"<question-demo></question-demo>"};
const text=(output:{content:{text:string}[]})=>JSON.parse(output.content[0]!.text);

test("extension registers two model-only inline tools, renderers, commands and turn handlers",()=>{
  const e=extension();assert.equal(e.tools.length,2);
  assert.equal(e.tool.name,"present_web_component");assert.equal(e.listTool.name,"list_web_components");
  assert.equal(e.tool.exposure,"model-only");assert.equal(e.tool.renderShell,"self");
  assert.ok(e.entries.has("web-component-card"));assert.ok(e.messages.has("web-component-response"));
  assert.ok(e.shortcuts.has("ctrl+alt+w"));
  assert.ok(e.commands.has("web-component"));assert.ok(e.commands.has("web-components"));
  assert.ok(e.events.has("input"));assert.ok(e.events.has("before_agent_start"));
  assert.ok(e.events.has("agent_settled"));assert.ok(e.events.has("session_shutdown"));
  assert.deepEqual(Object.keys(e.tool.parameters.properties).sort(),["component","data","html","title"]);
});
for(const mode of ["rpc","json","print"])test("non-TUI "+mode+" returns a clear error",async()=>{
  const e=extension();const output=await e.tool.execute("id",args,undefined,undefined,{mode});
  assert.equal(output.isError,true);assert.match(text(output).message,/interactive terminal mode/);
});
test("invalid inputs never create a browser",async()=>{
  const e=extension();
  const invalid=await e.tool.execute("id",{},undefined,undefined,e.ctx);
  assert.equal(invalid.isError,true);assert.match(invalid.details.message,/exactly one of component/);assert.equal(text(invalid).code,"INVALID_ARGUMENTS");
  const untitled=await e.tool.execute("id",{html:"<p>x</p>"},undefined,undefined,e.ctx);
  assert.match(text(untitled).message,/need a title/);
  const both=await e.tool.execute("id",{...args,component:"thing"},undefined,undefined,e.ctx);
  assert.match(text(both).message,/exactly one of component/);
  const blocked=await e.tool.execute("id",{title:"Framed",html:'<iframe src="data:text/html,hi"></iframe>'},undefined,undefined,e.ctx);
  assert.equal(text(blocked).code,"NESTED_FRAME");assert.match(text(blocked).message,/html:1/);
  assert.equal(e.views.length,0);
  // Even when the row rendered before the tool rejected the fragment, it must not
  // become an openable card.
  const framed={title:"Framed",html:'<iframe src="data:text/html,hi"></iframe>'};
  const card=e.tool.renderCall(framed,e.theme,e.context("blocked",framed));
  e.tool.renderResult({details:{title:"Framed",cardId:"blocked",status:"error",message:"blocked",code:"NESTED_FRAME"}},{},e.theme,e.context("blocked",framed));
  assert.equal(card.presentation,undefined);
  await e.events.get("session_start")({},e.ctx);
  card.handleMouse(e.mouse(1,0));
  assert.equal(e.views.length,0,"a rejected fragment never opens a browser");
  await e.events.get("session_shutdown")();
});
test("rendering returns immediately and never waits for the user",async()=>{
  const e=extension();
  const output=await e.tool.execute("one",args,undefined,undefined,e.ctx);
  assert.equal(output.isError,false);assert.deepEqual(text(output),{status:"displayed"});
  assert.equal(e.views.length,1);assert.equal(e.sent.length,0,"nothing is sent before the user acts");
  assert.equal(output.details.resolved,undefined,"inline HTML is not duplicated into the tool result");
  assert.equal(output.details.component,undefined);
});
test("one component renders at a time and a submission answers once, as a follow-up",async()=>{
  const e=extension();
  assert.deepEqual(text(await e.tool.execute("one",args,undefined,undefined,e.ctx)),{status:"displayed"});
  assert.deepEqual(text(await e.tool.execute("two",{...args,title:"Second"},undefined,undefined,e.ctx)),{status:"displayed"});
  assert.equal(e.views.length,2);
  assert.equal(e.views[0]!.paused,true,"the previous card is closed, not stacked");
  assert.equal(e.sent.length,0,"presented components never answer on their own");
  e.views[1]!.submit({choice:"design"});await delay(0);
  assert.equal(e.sent.length,1);
  assert.equal(e.sent[0].message.customType,"web-component-response");
  assert.equal(e.sent[0].options.triggerTurn,true);assert.equal(e.sent[0].options.deliverAs,"followUp");
  assert.deepEqual(JSON.parse(e.sent[0].message.content).value,{choice:"design"});
  assert.ok(e.views.every(view=>view.closed),"a submission closes the rendered component");
  e.views[1]!.submit({choice:"late"});await delay(0);
  assert.equal(e.sent.length,1,"a released runtime cannot answer twice");
  await e.events.get("session_shutdown")();
});
test("a component presented during an agent turn mounts when the run settles",async()=>{
  const e=extension();
  const busy={...e.ctx,isIdle:()=>false};
  const card=e.tool.renderCall(args,e.theme,e.context("one",args));
  assert.deepEqual(text(await e.tool.execute("one",args,undefined,undefined,busy)),{status:"displayed"});
  assert.equal(e.views.length,0,"nothing renders inside the agent's own turn");
  assert.match(card.render(96)[1]!,/renders when you take your turn/);
  e.events.get("agent_settled")!({aborted:false});
  assert.equal(e.views.length,1);assert.equal(card.open,true);
  await e.events.get("session_shutdown")();
});
test("typing a prompt or starting an agent run closes every rendered component",async()=>{
  const e=extension();
  await e.tool.execute("one",args,undefined,undefined,e.ctx);
  e.events.get("input")!({source:"interactive",text:"do something else"});
  assert.ok(e.views.every(view=>view.closed));
  await e.tool.execute("two",args,undefined,undefined,e.ctx);
  e.events.get("before_agent_start")!({messageType:"user",prompt:"hi"});
  assert.ok(e.views.every(view=>view.closed));
  await e.events.get("session_shutdown")();
});
test("a reopened card reports later submissions without a duplicate tool result",async()=>{
  const e=extension();const card=e.tool.renderCall(args,e.theme,e.context("one",args));
  await e.tool.execute("one",args,undefined,undefined,e.ctx);
  card.render(96);card.handleInput("\x11");
  assert.ok(card.render(96)[0]!.includes("[Reopen]"));
  card.handleMouse(e.mouse(1,0));e.views[0]!.submit({choice:"later"});await delay(0);
  assert.equal(e.sent.length,1);assert.equal(e.sent[0].message.customType,"web-component-response");
  assert.equal(e.sent[0].options.triggerTurn,true);
  assert.equal(JSON.parse(e.sent[0].message.content).value.choice,"later");
  await e.events.get("session_shutdown")();
});
test("history cards reopen from args without executing code during rendering",async()=>{
  const e=extension();const context=e.context("saved",args);
  const card=e.tool.renderCall(args,e.theme,context);
  e.tool.renderResult({details:{title:args.title,cardId:"saved",status:"displayed"}},{},e.theme,context);
  assert.equal(e.views.length,0);assert.match(card.render(96)[1]!,/to open/);
  assert.match(card.presentation!.html,/window\.pi/,"the bridge is rebuilt from the tool arguments");
  await e.events.get("session_start")({},e.ctx);card.handleMouse(e.mouse(1,0));assert.equal(e.views.length,1);
  await e.events.get("session_shutdown")();
});
test("a later call-renderer pass never strips the composed bridge",async()=>{
  const e=extension();const context=e.context("one",args);
  const card=e.tool.renderCall(args,e.theme,context);
  const output=await e.tool.execute("one",args,undefined,undefined,e.ctx);
  e.tool.renderResult({details:output.details},{},e.theme,e.context("one",args));
  const composed=card.presentation!.html;
  // Pi re-runs renderCall on every updateDisplay (invalidate, resize, arg update).
  e.tool.renderCall(args,e.theme,e.context("one",args));
  assert.equal(card.presentation!.html,composed,"raw arguments must never replace the resolved presentation");
  assert.match(card.presentation!.html,/window\.pi/);
  card.handleMouse(e.mouse(1,0));assert.equal(e.views.length,1);
  await e.events.get("session_shutdown")();
});
test("restored rows are openable once their result is complete",async()=>{
  const e=extension();
  // Pi builds history rows with argsComplete=false and only calls setArgsComplete()
  // for live calls, so completeness must also follow from a finished result.
  const history={...e.context("saved",args),argsComplete:false,isPartial:false};
  const card=e.tool.renderCall(args,e.theme,history);
  assert.equal(card.completeArgs,true);
  e.tool.renderResult({details:{title:args.title,cardId:"saved",status:"displayed"}},{},e.theme,history);
  await e.events.get("session_start")({},e.ctx);
  card.handleMouse(e.mouse(1,0));
  assert.equal(e.views.length,1,"a restored card opens from its composed arguments");
  await e.events.get("session_shutdown")();
});

test("a predefined component renders by name with its data model",async()=>{
  const e=extension();
  const root=await mkdtemp(join(tmpdir(),"pi-wc-ext-"));
  const dir=join(root,".pi","web-components","rating-form");
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,"component.html"),"<rating-form></rating-form>");
  await writeFile(join(dir,"meta.json"),JSON.stringify({
    description:"Collect a 1–5 rating.",
    defaultData:{score:3},dataSchema:{properties:{score:{type:"integer"}},required:["score"]},
  }));
  const ctx=e.ctxAt(root);
  const componentArgs={component:"rating-form",data:{score:5}};
  const card=e.tool.renderCall(componentArgs,e.theme,e.context("rating",componentArgs));
  assert.ok(card.render(96)[0]!.includes("Rating Form"),"the title hint shows while the component resolves");
  const namespaced=e.tool.renderCall({component:"project:rating-form"},e.theme,e.context("namespaced",{component:"project:rating-form"}));
  assert.ok(namespaced.render(96)[0]!.includes("Rating Form"),"namespaced references still show a readable hint");

  const output=await e.tool.execute("rating",componentArgs,undefined,undefined,ctx);
  assert.deepEqual(text(output),{status:"displayed"});
  assert.equal(e.views.length,1);
  assert.equal(output.details.component.name,"rating-form");
  assert.equal(output.details.component.source,"project");
  assert.equal(output.details.resolved.title,"Rating Form");
  assert.match(output.details.resolved.html,/window\.pi/);
  assert.match(output.details.resolved.html,/"score":5/);

  const unknown=await e.tool.execute("x",{component:"missing"},undefined,undefined,ctx);
  assert.equal(text(unknown).code,"UNKNOWN_COMPONENT");
  const badData=await e.tool.execute("y",{component:"rating-form",data:{}},undefined,undefined,ctx);
  assert.equal(text(badData).code,"INVALID_DATA");assert.match(text(badData).message,/missing required field "score"/);
  await e.events.get("session_shutdown")();
});
test("restored component cards reopen from the resolved presentation",async()=>{
  const e=extension();
  const root=await mkdtemp(join(tmpdir(),"pi-wc-ext-"));
  await mkdir(join(root,".pi","web-components","note"),{recursive:true});
  await writeFile(join(root,".pi","web-components","note","component.html"),"<note-card></note-card>");
  await writeFile(join(root,".pi","web-components","note","meta.json"),JSON.stringify({description:"Show a note."}));
  const ctx=e.ctxAt(root);
  const componentArgs={component:"note",data:{text:"hello"}};
  const output=await e.tool.execute("note",componentArgs,undefined,undefined,ctx);
  assert.deepEqual(text(output),{status:"displayed"});
  assert.match(output.details.resolved.html,/"text":"hello"/);
  await e.events.get("session_shutdown")();

  // A new session replays only the persisted tool args and details; the card must
  // still reopen even though the args carry no html.
  const saved=JSON.parse(JSON.stringify(output.details));
  const fresh=extension();const restoredCtx=fresh.ctxAt(root);
  await fresh.events.get("session_start")({},restoredCtx);
  const context=fresh.context("note",componentArgs);
  const card=fresh.tool.renderCall(componentArgs,fresh.theme,context);
  fresh.tool.renderResult({details:saved},{},fresh.theme,context);
  assert.equal(fresh.views.length,0,"history rendering never starts a browser");
  card.handleMouse(fresh.mouse(1,0));
  assert.equal(fresh.views.length,1,"the restored card reopens from details.resolved");
  await fresh.events.get("session_shutdown")();
});
test("list_web_components reports project and global registries",async()=>{
  const e=extension();
  const root=await mkdtemp(join(tmpdir(),"pi-wc-list-"));
  const home=await mkdtemp(join(tmpdir(),"pi-wc-home-"));
  const previous=process.env.PI_WEB_COMPONENTS_HOME;
  process.env.PI_WEB_COMPONENTS_HOME=join(home,".pi","web-components");
  try{
    for(const [base,name,description] of [[join(root,".pi","web-components"),"project-panel","A project panel."],[process.env.PI_WEB_COMPONENTS_HOME,"global-chart","A global chart."]] as const){
      await mkdir(join(base,name),{recursive:true});
      await writeFile(join(base,name,"component.html"),"<x-demo></x-demo>");
      await writeFile(join(base,name,"meta.json"),JSON.stringify({description}));
    }
    const output=await e.listTool.execute("l",{},undefined,undefined,e.ctxAt(root));
    assert.equal(output.isError,false);
    assert.match(output.content[0].text,/- project-panel · A project panel\./);
    assert.match(output.content[0].text,/- global-chart · A global chart\./);
    assert.equal(output.details.components,2);assert.deepEqual(output.details.roots.map((entry:string)=>entry.split(":")[0]),["project","global"]);
  }finally{
    if(previous===undefined)delete process.env.PI_WEB_COMPONENTS_HOME;else process.env.PI_WEB_COMPONENTS_HOME=previous;
  }
  await e.events.get("session_shutdown")();
});

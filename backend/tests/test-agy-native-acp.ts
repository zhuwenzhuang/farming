import { isChatTurnState } from '../../shared/chat-turn-state.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AcpRuntime } from '../acp-runtime.cjs';
import { ensureAgyConversationDatabase } from '../agy-conversation-store.cjs';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-agy-native-'));
  const executable = path.join(root, 'agy');
  const runtime = new AcpRuntime();
  try {
    fs.writeFileSync(executable, `#!${process.execPath}
const fs = require('fs'), path = require('path'), readline = require('readline');
const args = process.argv.slice(2);
if (args[0] !== 'acp' || !args.includes('--stdio') || args.includes('-p') || args.includes('models')) process.exit(2);
const home = path.join(args[args.indexOf('--gemini_dir')+1], args[args.indexOf('--app_data_dir')+1]);
fs.writeFileSync(path.join(home, 'telemetry-disabled'), String(args.includes('--disable-telemetry')));
const models = JSON.parse(fs.readFileSync(path.join(home,'catalog.json')));
const modern = path.basename(home) === 'two';
const sessions = new Map(), pending = new Map(), permissions = new Map();
const send = value => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\\n');
const modeOptions = ['default','accept-edits','auto','plan'].filter(value=>value!=='default'||!fs.existsSync(path.join(home,'omit-default'))).map(value=>({value,name:value}));
const config = state => [
 {id:'model',name:'Model',category:'model',type:'select',currentValue:state.model,options:models.map(value=>({value,name:value}))},
 {id:'thought_level',name:'Thinking Level',category:'thought_level',type:'select',currentValue:state.effort,options:[{value:'provider-effort',name:'Provider effort'}]},
 {id:'mode',name:'Mode',category:'mode',type:'select',currentValue:state.mode,options:modeOptions}];
readline.createInterface({input:process.stdin}).on('line', line=>{
 const req=JSON.parse(line), p=req.params||{};let result={};
 if (!req.method && permissions.has(req.id)) {
  const {promptId,sessionId}=permissions.get(req.id); permissions.delete(req.id);
  fs.writeFileSync(path.join(home,sessionId+'.permission'),JSON.stringify(req.result));
  if (promptId !== undefined) send({id:promptId,result:{stopReason:'end_turn'}});
  return;
 }
 if(req.method==='initialize') result={protocolVersion:1,agentInfo:{name:'Antigravity ACP Server',version:modern?'1.5.27':'1.5.5'},agentCapabilities:{loadSession:true,sessionCapabilities:{resume:{},close:{},...(modern?{fork:{}}:{})},mcpCapabilities:{http:modern},promptCapabilities:{embeddedContext:true,audio:modern}}};
 else if(req.method==='session/fork') {
  const state=sessions.get(p.sessionId), id=require('crypto').randomUUID();
  if(!modern || !state) throw Error('fork requires the loaded source');
  sessions.set(id,{...state});fs.writeFileSync(path.join(home,id+'.json'),JSON.stringify(state));
  result={sessionId:id,configOptions:config(state)};
 }
 else if(['session/new','session/load','session/resume'].includes(req.method)) {
  const id=p.sessionId||require('crypto').randomUUID();
  const state=p.sessionId?JSON.parse(fs.readFileSync(path.join(home,id+'.json'))):{model:models[0],effort:'provider-effort',mode:'default'};
  if(p._meta?.antigravity?.systemPrompt?.append!=='native bootstrap') throw Error('missing native system metadata');
  sessions.set(id,state);fs.writeFileSync(path.join(home,id+'.json'),JSON.stringify(state));
  if(p.mcpServers?.length) fs.writeFileSync(path.join(home,'received-mcp.json'),JSON.stringify(p.mcpServers));
  if(req.method==='session/load' && fs.existsSync(path.join(home,'late-replay'))) {
   setTimeout(()=>{
    send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Historical thought'}}}});
    send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Historical final reply'}}}});
   },30);
  }
  if(req.method==='session/load' && fs.existsSync(path.join(home,'post-load-wake'))) {
   setTimeout(()=>{
    send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Recovered autonomous update'}}}});
    const finish=setInterval(()=>{
     if(!fs.existsSync(path.join(home,'post-load-wake-done'))) return;
     clearInterval(finish);
     send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'usage_update',used:150,size:1000}}});
    },10);
   },30);
  }
  if(req.method==='session/load' && fs.existsSync(path.join(home,'burst-wake'))) {
   setTimeout(()=>{
    for(let i=1;i<=520;i++){
     send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:i===520?' TAIL_MARKER_520':'x'}}}});
    }
    send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'tool_call',toolCallId:'burst-tool',title:'Burst finish',kind:'execute',status:'completed'}}});
    const finish=setInterval(()=>{
     if(!fs.existsSync(path.join(home,'burst-wake-done'))) return;
     clearInterval(finish);
     send({method:'session/update',params:{sessionId:id,update:{sessionUpdate:'usage_update',used:200,size:1000}}});
    },10);
   },20);
  }
  result={sessionId:id,configOptions:config(state),modes:{currentModeId:state.mode,availableModes:modeOptions.map(x=>({id:x.value,name:x.name}))}};
 } else if(req.method==='session/set_config_option') {
  fs.appendFileSync(path.join(home,'requests.jsonl'),JSON.stringify(p)+'\\n');
  const state=sessions.get(p.sessionId);const option=config(state).find(x=>x.id===p.configId);
  if(!option?.options.some(x=>x.value===p.value)) {send({id:req.id,error:{code:-32602,message:'Unsupported native choice'}});return;}
  if(fs.existsSync(path.join(home,'reject'))) {send({id:req.id,error:{code:-32602,message:'Permission mode rejected'}});return;}
  if(fs.existsSync(path.join(home,'unconfirmed'))) {send({id:req.id,result:{configOptions:config(state)}});return;}
  state[p.configId==='thought_level'?'effort':p.configId]=p.value;fs.writeFileSync(path.join(home,p.sessionId+'.json'),JSON.stringify(state));result={configOptions:config(state)};
  send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'config_option_update',configOptions:config(state)}}});
 } else if(req.method==='session/prompt') {
  if(p.prompt.some(block=>block.type==='resource')) {
   fs.writeFileSync(path.join(home,'received-media.json'),JSON.stringify(p.prompt));
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'tool_call',toolCallId:'reviewed',title:'Inspect',kind:'read',status:'pending',_meta:{antigravity:{autoReview:{decision:'approved'}}}});
   update({sessionUpdate:'tool_call_update',toolCallId:'reviewed',status:'completed',_meta:{}});
   send({id:req.id,result:{stopReason:'end_turn'}});return;
  }
  if(['native-auto','native-default','config-auto'].includes(p.prompt[0].text)) {
   const state=sessions.get(p.sessionId); state.mode=p.prompt[0].text==='native-default'?'default':'auto';
   send({method:'session/update',params:{sessionId:p.sessionId,update:p.prompt[0].text==='config-auto'
    ?{sessionUpdate:'config_option_update',configOptions:config(state)}
    :{sessionUpdate:'current_mode_update',currentModeId:state.mode}}});
   send({id:req.id,result:{stopReason:'end_turn'}});return;
  }
  if(p.prompt[0].text==='drop-mode') {
   send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'config_option_update',configOptions:config(sessions.get(p.sessionId)).filter(x=>x.id!=='mode')}}});
   send({id:req.id,result:{stopReason:'end_turn'}});return;
  }
  if(p.prompt[0].text==='permission') {
   send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'config_option_update',configOptions:config(sessions.get(p.sessionId))}}});
   const id='permission-'+req.id; permissions.set(id,{promptId:req.id,sessionId:p.sessionId});
   send({id,method:'session/request_permission',params:{sessionId:p.sessionId,toolCall:{toolCallId:id,title:'Write isolated proof',kind:'execute',status:'pending'},options:[{optionId:'always',name:'Always',kind:'allow_always'},{optionId:'once',name:'Once',kind:'allow_once'},{optionId:'deny',name:'Deny',kind:'reject_once'}]}});return;
  }
  if(p.prompt[0].text==='daemon with permission') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'tool_call',toolCallId:'report-daemon',title:'Generate report',kind:'execute',
     status:'in_progress',rawInput:{CommandLine:'make report',IsDaemon:true}});
   send({id:req.id,result:{stopReason:'end_turn'}});
   const flags=['daemon-exit','daemon-ask','daemon-reply'];
   const timer=setInterval(()=>{
    const flag=flags[0]; if(!fs.existsSync(path.join(home,flag))) return;
    flags.shift();
    if(flag==='daemon-exit') update({sessionUpdate:'tool_call_update',toolCallId:'report-daemon',status:'completed'});
    else if(flag==='daemon-ask') {
     const id='follow-up-permission'; permissions.set(id,{sessionId:p.sessionId});
     send({id,method:'session/request_permission',params:{sessionId:p.sessionId,
       toolCall:{toolCallId:'inspect-report',title:'Read report',kind:'read',status:'pending'},
       options:[{optionId:'once',name:'Allow',kind:'allow_once'}]}});
    } else {
     clearInterval(timer);
     update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Report is ready'}});
     update({sessionUpdate:'usage_update',used:120,size:1000});
    }
   },10);
   return;
  }
  if(p.prompt[0].text==='fast background') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   const inbox=path.join(home,'brain',p.sessionId,'.system_generated','messages');
   fs.mkdirSync(inbox,{recursive:true});
   fs.writeFileSync(path.join(inbox,'result.json'),JSON.stringify({id:'result',priority:'MESSAGE_PRIORITY_HIGH'}));
   update({sessionUpdate:'tool_call',toolCallId:'fast',kind:'execute',title:'Build',status:'in_progress'});
   update({sessionUpdate:'tool_call_update',toolCallId:'fast',status:'completed'});
   send({id:req.id,result:{stopReason:'end_turn'}});
   const timer=setInterval(()=>{
    if(!fs.existsSync(path.join(home,'read-result'))) return;
    clearInterval(timer);
    fs.writeFileSync(path.join(inbox,'read.json'),JSON.stringify({result:true}));
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Read build result'}});
    update({sessionUpdate:'usage_update',used:120,size:1000});
   },10);
   return;
  }
  if(p.prompt[0].text==='background') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   const command = (id, daemon) => update({sessionUpdate:'tool_call',toolCallId:id,title:'Run command',kind:'execute',
     status:'in_progress',rawInput:{CommandLine:'make test',WaitMsBeforeAsync:10,IsDaemon:daemon}});
   command('build',false); command('tests',false); command('server',true);
   send({id:req.id,result:{stopReason:'end_turn'}});
   const flags=['build','tests','reply'];
   const tick=setInterval(()=>{
    const flag=flags[0]; if(!fs.existsSync(path.join(home,flag))) return;
    flags.shift();
    if(flag==='reply') {
     update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Tests finished'}});
     update({sessionUpdate:'usage_update',used:120,size:1000});
     clearInterval(tick);
    } else {
     update({sessionUpdate:'tool_call_update',toolCallId:flag,status:'completed'});
     update({sessionUpdate:'usage_update',used:100,size:1000});
    }
   },10);
   return;
  }
  if(p.prompt[0].text==='autonomous wake') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Scheduled follow-up'}});
   send({id:req.id,result:{stopReason:'end_turn'}});
   const flags=['wake-tool','wake-done','wake-reply'];
   const timer=setInterval(()=>{
    const flag=flags[0]; if(!fs.existsSync(path.join(home,flag))) return;
    flags.shift();
    if(flag==='wake-tool') update({sessionUpdate:'tool_call',toolCallId:'auto-check',title:'Run command',kind:'execute',status:'in_progress',rawInput:{CommandLine:'make check'}});
    else if(flag==='wake-done') update({sessionUpdate:'tool_call_update',toolCallId:'auto-check',status:'completed'});
    else {
     clearInterval(timer);
     update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Autonomous check complete'}});
     update({sessionUpdate:'usage_update',used:130,size:1000});
    }
   },10);
   return;
  }
  if(p.prompt[0].text==='scheduled workflow') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'tool_call',toolCallId:'sched-1',title:'schedule',kind:'other',status:'in_progress',
     rawInput:{DurationSeconds:180,Prompt:'Check pipeline status',TimerCondition:'never'}});
   update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Timer armed for 3 minutes.'}});
   send({id:req.id,result:{stopReason:'end_turn'}});
   const flags=['sched-fire','sched-done','chunk-wake'];
   const timer=setInterval(()=>{
    const flag=flags[0]; if(!fs.existsSync(path.join(home,flag))) return;
    flags.shift();
    if(flag==='sched-fire') {
     update({sessionUpdate:'tool_call_update',toolCallId:'sched-1',status:'completed'});
     update({sessionUpdate:'tool_call',toolCallId:'poll-1',title:'Run command',kind:'execute',status:'in_progress',rawInput:{CommandLine:'check-pipeline'}});
    } else if(flag==='sched-done') {
     update({sessionUpdate:'tool_call_update',toolCallId:'poll-1',status:'completed'});
     update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Pipeline still running, waiting again.'}});
     update({sessionUpdate:'usage_update',used:140,size:1000});
    } else {
     clearInterval(timer);
     update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Direct autonomous update.'}});
     update({sessionUpdate:'usage_update',used:145,size:1000});
    }
   },10);
   return;
  }
  if(p.prompt[0].text==='workflow background') {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'tool_call',toolCallId:'wf-1',title:'run_workflow',kind:'other',status:'in_progress',rawInput:{Script:'print(1)'}});
   send({id:req.id,result:{stopReason:'end_turn'}});
   const timer=setInterval(()=>{
    if(!fs.existsSync(path.join(home,'workflow-done'))) return;
    clearInterval(timer);
    update({sessionUpdate:'tool_call_update',toolCallId:'wf-1',status:'completed'});
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Workflow finished.'}});
    update({sessionUpdate:'usage_update',used:148,size:1000});
   },10);
   return;
  }
  if(p.prompt[0].text.includes('manage_task') && p.prompt[0].text.includes('task-7')) {
   const update = u => send({method:'session/update',params:{sessionId:p.sessionId,update:u}});
   update({sessionUpdate:'tool_call',toolCallId:'kill-sched',title:'manage_task',kind:'other',status:'in_progress',
     rawInput:{Action:'kill',TaskId:p.sessionId+'/task-7'}});
   update({sessionUpdate:'tool_call_update',toolCallId:'sched-hydrated',status:'failed'});
   update({sessionUpdate:'tool_call_update',toolCallId:'kill-sched',status:'completed'});
   update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Schedule cancelled.'}});
   update({sessionUpdate:'usage_update',used:149,size:1000});
   send({id:req.id,result:{stopReason:'end_turn'}});
   return;
  }
  if(p.prompt[0].text==='wait') {pending.set(p.sessionId,req.id);send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'waiting'}}}});return;}
  send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'native '+sessions.get(p.sessionId).model}}}});result={stopReason:'end_turn'};
 } else if(req.method==='session/cancel') {
  if (fs.existsSync(path.join(home,'reply'))) send({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'tool_call_update',toolCallId:'server',status:'failed'}}});
  const id=pending.get(p.sessionId);if(id)send({id,result:{stopReason:'cancelled'}});pending.delete(p.sessionId);}
 else if(req.method==='session/close') sessions.delete(p.sessionId);
 if(req.id!==undefined)send({id:req.id,result});
});
`, { mode: 0o755 });
    const prepare = (agentId: string, home: string, sessionId?: string) => runtime.prepareAgent({
      agentId, provider: 'agy', executable, providerHomePath: home, cwd: root,
      ...(path.basename(home) === 'two' ? { allowAcpTelemetry: true } : {}),
      configDir: path.join(root, 'config'), approvalMode: 'full', farmingSystemPrompt: 'native bootstrap',
      ...(sessionId ? { sessionId, historyMode: 'load' } : {}),
    });
    const homes = ['one', 'two'].map(name => path.join(root, name));
    for (const [i, home] of homes.entries()) {
      fs.mkdirSync(home);fs.writeFileSync(path.join(home, 'catalog.json'), JSON.stringify([`new-provider-model-${i}`, `another-model-${i}`]));
    }
    const sessions = await Promise.all(homes.map((home,i)=>prepare(`agy-${i}`,home)));
    assert.deepEqual(homes.map(home => fs.readFileSync(path.join(home, 'telemetry-disabled'), 'utf8')), ['true', 'false']);
    const mcpServers = [{ name: 'docs', type: 'http', url: 'https://example.test/mcp', headers: [] }];
    const options = (agentId: string, home: string) => ({
      agentId, provider: 'agy', providerHomePath: home, executable, cwd: root,
      configDir: path.join(root, 'config'), farmingSystemPrompt: 'native bootstrap', mcpServers,
    });
    assert.equal(runtime.getSession('agy-0').supportsFork, false);
    await assert.rejects(runtime.prepareAgent(options('old-mcp', homes[0])), /1.5.26/);
    await assert.rejects(runtime.prepareAgent({ ...options('sse', homes[1]), mcpServers: [{ ...mcpServers[0], type: 'sse' }] }), /transport/);
    const sourceId = sessions[1].sessionId;
    const fork = await runtime.runWithForkReservation('agy-1', { requireLoad: true }, binding => runtime.prepareAgent({
      ...options('child', homes[1]), forkSourceSessionId: sourceId, forkOriginSessionId: sourceId,
      forkSourceCheckpoint: runtime.bindingCheckpoint(binding).exportCheckpoint(),
    }));
    assert.notEqual(fork.sessionId, sourceId);
    assert.equal(runtime.getTranscriptSession('child').forkOrigin?.sourceSessionId, sourceId);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(homes[1], 'received-mcp.json'), 'utf8')), mcpServers);
    const media = [{ type: 'audio', mimeType: 'audio/wav', data: 'YQ==' },
      ...['application/pdf', 'video/mp4'].map(mimeType => ({ type: 'resource', resource: { mimeType, uri: 'file:///fixture', blob: 'Yg==' } }))];
    assert.equal(runtime.getSession('child').supportsBinaryPromptResources, true);
    await runtime.prompt('child', media);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(homes[1], 'received-media.json'), 'utf8')), media);
    assert.match(String((await runtime.getToolEntry('child', 'reviewed'))?.toolReviewDetail), /approved/);
    assert.equal(runtime.getSession('agy-0').supportsBinaryPromptResources, false);
    await assert.rejects(runtime.prompt('agy-0', media), /binary prompt resources/);
    await runtime.unregisterAgentAndWait('child');
    const value = (agent: string, id: string) => {
      const options = runtime.getSession(agent)?.configOptions;
      assert(Array.isArray(options));
      return (options as Array<{ id: string; currentValue: unknown }>).find(option => option.id === id)?.currentValue;
    };
    assert.equal(value('agy-0','model'),'new-provider-model-0');
    assert.equal(value('agy-1','model'),'new-provider-model-1');
    assert.equal(value('agy-0','mode'),'bypassPermissions');
    assert.equal(JSON.parse(fs.readFileSync(path.join(homes[0], sessions[0].sessionId + '.json'),'utf8')).mode, 'default');
    assert.equal(runtime.canSteer('agy-0'),false,'unsupported native capabilities are not synthesized');
    await runtime.setSessionConfigOption('agy-0','model','another-model-0');
    assert.equal(value('agy-0','mode'),'bypassPermissions', 'native config notifications retain client policy');
    assert.equal(value('agy-1','model'),'new-provider-model-1');
    await assert.rejects(runtime.setSessionConfigOption('agy-0','model','not-advertised'));
    const waitFor = async (predicate: () => boolean, timeoutMs = 3000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('Permission state transition timed out');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    const settlements: string[] = [];
    const background = runtime.prompt('agy-0', [{ type: 'text', text: 'background' }], {
      onTurnSettled: result => { settlements.push(result.stopReason); },
    });
    for (const [count, flag] of [[2, 'build'], [1, 'tests'], [0, 'reply']] as const) {
      await waitFor(() => {
        const turn = runtime.getSession('agy-0').chatTurn;
        return isChatTurnState(turn) && turn.backgroundCommands === count;
      });
      assert.equal(runtime.getSession('agy-0').state, 'working');
      assert.equal(runtime.getSession('agy-1').state, 'idle');
      assert.deepEqual(settlements, [], 'an intermediate reply must not notify completion');
      fs.writeFileSync(path.join(homes[0], flag), '');
    }
    await background;
    assert.deepEqual(settlements, ['end_turn']);
    assert.equal(runtime.getSession('agy-0').state, 'idle');
    const fast = runtime.prompt('agy-0', [{type: 'text', text: 'fast background'}]);
    await waitFor(() => {
      const turn = runtime.getSession('agy-0').chatTurn;
      return isChatTurnState(turn) && turn.status === 'active' && turn.backgroundCommands === 0;
    });
    fs.writeFileSync(path.join(homes[0], 'read-result'), '');
    await fast;
    const permissionResult = () => JSON.parse(fs.readFileSync(path.join(homes[0], sessions[0].sessionId + '.permission'), 'utf8'));
    await runtime.prompt('agy-0', [{ type: 'text', text: 'permission' }]);
    assert.equal(permissionResult().outcome.optionId, 'once', 'full access must never persist allow_always rules');
    await runtime.setSessionMode('agy-0', 'default');
    await runtime.prompt('agy-0', [{ type: 'text', text: 'daemon with permission' }]);
    assert.equal(runtime.getSession('agy-0').state, 'idle');
    fs.writeFileSync(path.join(homes[0], 'daemon-exit'), '');
    await waitFor(() => runtime.getSession('agy-0').providerTurnId === 'background:report-daemon');
    assert.equal(runtime.getSession('agy-0').state, 'working', 'a daemon exit wakes the provider before its first reply');
    fs.writeFileSync(path.join(homes[0], 'daemon-ask'), '');
    const wakeBinding = runtime.bindings.get('agy-0')!;
    await waitFor(() => wakeBinding.pendingPermissions.size === 1);
    const wakePermission = [...wakeBinding.pendingPermissions.values()][0];
    runtime.respondPermission('agy-0', String(wakePermission.requestId), 'once');
    assert.equal(runtime.getSession('agy-0').providerTurnId, 'background:report-daemon');
    fs.writeFileSync(path.join(homes[0], 'daemon-reply'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    await runtime.setSessionMode('agy-0', 'bypassPermissions');
    await runtime.prompt('agy-0', [{ type: 'text', text: 'autonomous wake' }]);
    assert.equal(runtime.getSession('agy-0').state, 'idle');
    fs.writeFileSync(path.join(homes[0], 'wake-tool'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'working' && runtime.getSession('agy-0').providerTurnId === 'background:auto-check');
    const backgroundCommands = () => {
      const turn = runtime.getSession('agy-0').chatTurn;
      return isChatTurnState(turn) ? turn.backgroundCommands : undefined;
    };
    assert.equal(backgroundCommands(), 1);
    fs.writeFileSync(path.join(homes[0], 'wake-done'), '');
    await waitFor(() => backgroundCommands() === 0);
    assert.equal(runtime.getSession('agy-0').state, 'working', 'autonomous wake remains working until its reply settles');
    fs.writeFileSync(path.join(homes[0], 'wake-reply'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    await runtime.setSessionMode('agy-0', 'default');
    for (const mode of ['default', 'auto', 'accept-edits', 'plan']) {
      await runtime.setSessionMode('agy-0', mode);
      const turn = runtime.prompt('agy-0', [{ type: 'text', text: 'permission' }]);
      const binding = runtime.bindings.get('agy-0')!;
      await waitFor(() => binding.pendingPermissions.size === 1);
      assert.equal(value('agy-1', 'mode'), 'bypassPermissions', 'another Home must retain its permission policy');
      const permission = [...binding.pendingPermissions.values()][0];
      runtime.respondPermission('agy-0', permission.requestId as string, 'deny');
      await turn;
      assert.equal(permissionResult().outcome.optionId, 'deny', `${mode} must leave native requests to the user`);
      await runtime.setSessionConfigOption('agy-0', 'mode', 'bypassPermissions');
      await runtime.prompt('agy-0', [{ type: 'text', text: 'permission' }]);
      assert.equal(permissionResult().outcome.optionId, 'once');
    }
    for (const failure of ['reject', 'unconfirmed']) {
      await runtime.setSessionConfigOption('agy-0', 'mode', 'auto');
      const count = () => fs.readFileSync(path.join(homes[0], 'requests.jsonl'), 'utf8').trim().split('\n').length;
      const before = count();
      fs.writeFileSync(path.join(homes[0], failure), '');
      await assert.rejects(runtime.setSessionConfigOption('agy-0', 'mode', 'bypassPermissions'), /rejected|did not confirm/);
      assert.equal(count(), before + 1, 'permission mutations must not be replayed');
      assert.equal(value('agy-0', 'mode'), 'auto', 'a failed request cannot enable full access');
      fs.unlinkSync(path.join(homes[0], failure));
    }
    await runtime.setSessionConfigOption('agy-0', 'mode', 'bypassPermissions');
    await runtime.prompt('agy-0',[{type:'text',text:'hello'}]);
    const pending=runtime.prompt('agy-0',[{type:'text',text:'wait'}]);
    await new Promise<void>((resolve,reject)=>{
      const deadline=Date.now()+3000;
      const check=()=>{
        if(JSON.stringify(runtime.getSession('agy-0')).includes('waiting'))resolve();
        else if(Date.now()>deadline)reject(new Error('native prompt did not start'));
        else setTimeout(check,10);
      };check();
    });
    const deferred = await runtime.setSessionConfigOption('agy-0', 'mode', 'default');
    assert.equal('deferred' in deferred && deferred.deferred, true);
    assert.equal(value('agy-0', 'mode'), 'bypassPermissions', 'permission changes wait until the active Turn settles');
    await runtime.cancel('agy-0');await pending;
    await waitFor(() => value('agy-0', 'mode') === 'default');
    await runtime.setSessionConfigOption('agy-0', 'mode', 'bypassPermissions');
    const savedOverrides = runtime.bindings.get('agy-0')!.restartOptions.configOverrides;
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', configOverrides: savedOverrides });
    assert.equal(value('agy-0','model'),'another-model-0');
    assert.equal(value('agy-0','mode'),'bypassPermissions', 'saved full access overrides the restricted launch default');
    await runtime.prompt('agy-0', [{ type: 'text', text: 'permission' }]);
    assert.equal(permissionResult().outcome.optionId, 'once');
    await runtime.prompt('agy-0', [{ type: 'text', text: 'drop-mode' }]);
    assert.equal(runtime.getSession('agy-0').currentModeId, '', 'removed capability revokes Full access');
    const controller = new AbortController();
    const lostCapabilityBinding = runtime.bindings.get('agy-0')!;
    const permissionAfterRemoval = runtime.requestPermission(lostCapabilityBinding, { sessionId: sessions[0].sessionId,
      options: [{ optionId: 'once', kind: 'allow_once' }] }, controller.signal);
    assert.equal(lostCapabilityBinding.pendingPermissions.size, 1, 'launch full is not a fallback after capability removal');
    controller.abort();await permissionAfterRemoval;
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', configOverrides: savedOverrides });
    assert.equal(value('agy-0', 'mode'), 'bypassPermissions');
    await runtime.prompt('agy-0', [{ type: 'text', text: 'native-auto' }]);
    assert.equal(value('agy-0', 'mode'), 'auto', 'a native mode change revokes client full access');
    const nativeOverrides = runtime.bindings.get('agy-0')!.restartOptions.configOverrides;
    assert.equal(nativeOverrides?.find(change => change.configId === 'mode')?.value, 'auto',
      'native permission changes must replace the saved Full access policy');
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'full', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', configOverrides: nativeOverrides });
    assert.equal(value('agy-0', 'mode'), 'auto', 'existing saved auto must never be migrated to full access');
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', configOverrides: [{ configId: 'effort', value: 'provider-effort' }] });
    assert.deepEqual(runtime.bindings.get('agy-0')!.restartOptions.configOverrides,
      [{ configId: 'thought_level', value: 'provider-effort' }], 'legacy effort survives the native ACP migration');
    assert.deepEqual(runtime.getSession('agy-0').configOverrideWarnings, []);
    for (const change of ['native-default', 'config-auto']) {
      await runtime.setSessionConfigOption('agy-0', 'mode', 'bypassPermissions');
      if (change === 'native-default') runtime.bindings.get('agy-0')!.modes = null;
      if (change === 'config-auto') {
        runtime.bindings.get('agy-0')!.restartOptions.configOverrides = [];
      }
      await runtime.prompt('agy-0', [{ type: 'text', text: change }]);
      const expected = change === 'native-default' ? 'default' : 'auto';
      assert.equal(value('agy-0', 'mode'), expected, 'an explicit native mode update supersedes client policy');
      assert.equal(runtime.bindings.get('agy-0')!.restartOptions.configOverrides?.find(item => item.configId === 'mode')?.value, expected);
      const turn = runtime.prompt('agy-0', [{ type: 'text', text: 'permission' }]);
      const binding = runtime.bindings.get('agy-0')!;
      await waitFor(() => binding.pendingPermissions.size === 1);
      runtime.respondPermission('agy-0', [...binding.pendingPermissions.values()][0].requestId as string, 'deny');
      await turn;
      assert.equal(permissionResult().outcome.optionId, 'deny');
    }
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', configOverrides: [
        { configId: 'thought_level', value: 'provider-effort' }, { configId: 'effort', value: 'obsolete-effort' },
      ] });
    assert.deepEqual(runtime.bindings.get('agy-0')!.restartOptions.configOverrides,
      [{ configId: 'thought_level', value: 'provider-effort' }], 'the canonical setting wins regardless of alias order');
    assert.deepEqual(runtime.getSession('agy-0').configOverrideWarnings, []);
    // Late session/load replay updates on a freshly connected session must never open a live background turn.
    fs.writeFileSync(path.join(homes[0], 'late-replay'), '');
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
    await waitFor(() => JSON.stringify(runtime.getSession('agy-0').entries).includes('Historical final reply'));
    assert.equal(runtime.getSession('agy-0').state, 'idle', 'late history replay must not activate a live turn');
    assert.equal(runtime.getSession('agy-0').providerTurnId || '', '');
    fs.unlinkSync(path.join(homes[0], 'late-replay'));

    // Scheduled timers stay observable while idle and open isolated autonomous turns when they wake.
    await runtime.prompt('agy-0', [{ type: 'text', text: 'scheduled workflow' }]);
    const scheduledTasksOf = (agent: string) => {
      const list = runtime.getSession(agent).scheduledTasks;
      return Array.isArray(list)
        ? list as Array<{ id: string; command?: string; taskReference?: string; stopMode?: string; canStop?: boolean }>
        : [];
    };
    const armedSession = runtime.getSession('agy-0');
    assert.equal(armedSession.state, 'idle', 'active schedule timer must not keep the foreground turn spinning');
    assert.equal(armedSession.scheduledTaskCount, 1);
    assert.equal(scheduledTasksOf('agy-0').length, 1);
    assert.equal(scheduledTasksOf('agy-0')[0]?.command, 'Check pipeline status');
    assert.ok(typeof armedSession.nextWakeAt === 'number' && armedSession.nextWakeAt > Date.now());
    const userTurnBeforeWake = [...armedSession.entries].reverse().find(entry => entry.type === 'message' && entry.role === 'user');
    assert.ok(userTurnBeforeWake);
    const userTurnCompletedAt = userTurnBeforeWake.turnCompletedAt;
    assert.equal(userTurnBeforeWake.turnStopReason, 'end_turn');

    fs.writeFileSync(path.join(homes[0], 'sched-fire'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'working' && runtime.getSession('agy-0').scheduledTaskCount === 0);
    const wakingEntries = runtime.getSession('agy-0').entries;
    const autoTurnIndex = wakingEntries.findIndex(entry => entry.type === 'autonomous_turn' && entry.trigger === 'schedule');
    const pollToolIndex = wakingEntries.findIndex(entry => entry.type === 'tool' && entry.id === 'poll-1');
    const armedReplyIndex = wakingEntries.findIndex(entry => entry.type === 'message' && entry.role === 'assistant'
      && JSON.stringify(entry.content).includes('Timer armed for 3 minutes.'));
    assert.ok(autoTurnIndex > armedReplyIndex, 'autonomous wake anchor must follow the previous settled reply');
    assert.ok(pollToolIndex > autoTurnIndex, 'autonomous wake anchor must precede the waking tool call');

    fs.writeFileSync(path.join(homes[0], 'sched-done'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    const settledAutoEntries = runtime.getSession('agy-0').entries;
    const settledAutoTurn = settledAutoEntries[autoTurnIndex];
    assert.equal(settledAutoTurn.turnStopReason, 'end_turn');
    assert.ok(typeof settledAutoTurn.turnCompletedAt === 'number');
    assert.equal(userTurnBeforeWake.turnCompletedAt, userTurnCompletedAt, 'settling an autonomous wake must not overwrite the prior user turn');

    // A chunk-initiated autonomous wake without a preceding tool call opens its own turn instead of merging text.
    fs.writeFileSync(path.join(homes[0], 'chunk-wake'), '');
    await waitFor(() => runtime.getSession('agy-0').entries.some(entry => entry.type === 'message' && entry.role === 'assistant'
      && JSON.stringify(entry.content).includes('Direct autonomous update.')));
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    const afterChunkWake = runtime.getSession('agy-0').entries;
    const autonomousAnchors = afterChunkWake.filter(entry => entry.type === 'autonomous_turn');
    assert.equal(autonomousAnchors.length, 2, 'chunk-initiated wake must open a separate autonomous turn');
    const priorWakeReply = afterChunkWake.find(entry => entry.type === 'message' && entry.role === 'assistant'
      && JSON.stringify(entry.content).includes('Pipeline still running, waiting again.'));
    assert.ok(priorWakeReply);
    assert.ok(!JSON.stringify(priorWakeReply.content).includes('Direct autonomous update.'),
      'chunk-initiated wake must not merge into the previous settled answer');

    // run_workflow holds the foreground turn active until it completes and replies.
    const wfPrompt = runtime.prompt('agy-0', [{ type: 'text', text: 'workflow background' }]);
    await waitFor(() => {
      const turn = runtime.getSession('agy-0').chatTurn;
      return isChatTurnState(turn) && turn.status === 'active' && turn.backgroundCommands === 1;
    });
    assert.equal(runtime.getSession('agy-0').state, 'working');
    fs.writeFileSync(path.join(homes[0], 'workflow-done'), '');
    await wfPrompt;
    assert.equal(runtime.getSession('agy-0').state, 'idle');

    // Post-reconnect SQLite hydration restores live schedules with Stop handles and authenticates live post-load wakes.
    assert.equal(ensureAgyConversationDatabase(homes[0], sessions[0].sessionId), true);
    const nativeDb = new DatabaseSync(path.join(homes[0], 'conversations', `${sessions[0].sessionId}.db`));
    const pbField = (tag: number, value: Buffer | string) => {
      const bytes = Buffer.from(value);
      return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
    };
    const pbVarint = (num: number) => {
      const out: number[] = [];
      let rem = num;
      while (rem >= 0x80) { out.push((rem & 0x7f) | 0x80); rem = Math.floor(rem / 128); }
      out.push(rem);
      return Buffer.from(out);
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const schedMeta = Buffer.concat([
      pbField(0x0a, Buffer.concat([Buffer.from([0x08]), pbVarint(nowSec)])),
      pbField(0x22, Buffer.concat([
        pbField(0x0a, 'sched-hydrated'),
        pbField(0x12, 'schedule'),
        pbField(0x1a, JSON.stringify({ DurationSeconds: 240, Prompt: 'Hydrated check' })),
      ])),
    ]);
    nativeDb.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (1, 132, 2, ?, ?)')
      .run(schedMeta, pbField(0x0a, `${sessions[0].sessionId}/task-7`));

    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
    await waitFor(() => runtime.getSession('agy-0').scheduledTaskCount === 1
      && scheduledTasksOf('agy-0')[0]?.canStop === true);
    const hydrated = scheduledTasksOf('agy-0')[0];
    assert.equal(hydrated?.command, 'Hydrated check');
    assert.equal(hydrated?.taskReference, 'task-7');
    assert.equal(hydrated?.stopMode, 'agent');
    const stopResult = await runtime.cancelBackgroundTask('agy-0', hydrated!.id, runtime.bindingEpoch('agy-0'));
    assert.deepEqual(stopResult, { stopped: true });
    assert.equal(runtime.getSession('agy-0').scheduledTaskCount, 0);
    nativeDb.exec('UPDATE steps SET status = 3 WHERE idx = 1');

    // Simulate a restart after a tool finished but its notification was never delivered.
    const inbox = path.join(homes[0], 'brain', sessions[0].sessionId, '.system_generated', 'messages');
    fs.mkdirSync(path.join(inbox, 'undelivered'), { recursive: true });
    fs.writeFileSync(path.join(inbox, 'undelivered', 'old'), '');
    fs.writeFileSync(path.join(inbox, 'old.json'), JSON.stringify({
      id: 'old', priority: 'MESSAGE_PRIORITY_HIGH', timestamp: new Date(Date.now() - 3_600_000).toISOString(),
    }));
    await runtime.unregisterAgentAndWait('agy-0');
    await prepare('agy-0', homes[0], sessions[0].sessionId);
    const recovered = runtime.bindings.get('agy-0')!;
    await recovered.nativeWorkHydration;
    assert.equal(runtime.getSession('agy-0').state, 'idle', 'an old result must not open a recovery turn');
    assert.equal(runtime.getSession('agy-0').entries.some(e => e.type === 'autonomous_turn'), false);

    // Genuine live wake after session/load (verified by live planner step in SQLite) activates even when stopReason is '',
    // and non-forced idle release must not terminate the waking Agent.
    nativeDb.prepare('INSERT INTO steps (idx, step_type, status) VALUES (2, 15, 8)').run();
    fs.writeFileSync(path.join(homes[0], 'post-load-wake'), '');
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
    await waitFor(() => runtime.getSession('agy-0').state === 'working'
      && runtime.getSession('agy-0').entries.some(entry => entry.type === 'autonomous_turn'));
    await assert.rejects(runtime.retainAgent('agy-0', false), /working/i,
      'non-forced idle release must reject and not terminate an active autonomous wake');
    assert.equal(runtime.getSession('agy-0').state, 'working');
    nativeDb.exec('UPDATE steps SET status = 3 WHERE idx = 2');
    fs.writeFileSync(path.join(homes[0], 'post-load-wake-done'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    fs.unlinkSync(path.join(homes[0], 'post-load-wake'));
    fs.unlinkSync(path.join(homes[0], 'post-load-wake-done'));

    // A 520-notification burst during deferred wake verification must overflow cleanly without dropping
    // assistant text, tool transitions, or the terminal usage_update.
    nativeDb.prepare('INSERT INTO steps (idx, step_type, status) VALUES (3, 15, 8)').run();
    fs.writeFileSync(path.join(homes[0], 'burst-wake'), '');
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
    await waitFor(() => {
      const snap = runtime.getSession('agy-0');
      const hasMarker = snap.entries.some(e => e.type === 'message' && Array.isArray(e.content) && e.content.some(b => typeof b.text === 'string' && b.text.includes('TAIL_MARKER_520')));
      const hasTool = snap.entries.some(e => e.type === 'tool' && e.id === 'burst-tool' && e.status === 'completed');
      return snap.state === 'working' && hasMarker && hasTool;
    }, 8000);
    nativeDb.exec('UPDATE steps SET status = 3 WHERE idx = 3');
    fs.writeFileSync(path.join(homes[0], 'burst-wake-done'), '');
    await waitFor(() => runtime.getSession('agy-0').state === 'idle', 8000);
    fs.unlinkSync(path.join(homes[0], 'burst-wake-done'));

    // A 520-notification burst with NO active SQLite work must preserve all notifications without
    // fabricating an unverified autonomous turn.
    await runtime.unregisterAgentAndWait('agy-0');
    await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
      configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
      sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
    await waitFor(() => {
      const snap = runtime.getSession('agy-0');
      return snap.entries.some(e => e.type === 'message' && Array.isArray(e.content) && e.content.some(b => typeof b.text === 'string' && b.text.includes('TAIL_MARKER_520')))
        && snap.entries.some(e => e.type === 'tool' && e.id === 'burst-tool' && e.status === 'completed');
    }, 8000);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(runtime.getSession('agy-0').state, 'idle', 'passive burst overflow without SQLite proof must not fabricate a working autonomous turn');
    assert.equal(runtime.getSession('agy-0').entries.some(e => e.type === 'autonomous_turn'), false);
    nativeDb.close();
    fs.unlinkSync(path.join(homes[0], 'burst-wake'));

    // Failed initial SQLite hydration (corrupt DB) must block non-forced idle release instead of assuming inactivity.
    const corruptDbPath = path.join(homes[0], 'conversations', `${sessions[0].sessionId}.db`);
    const savedDbBytes = fs.readFileSync(corruptDbPath);
    try {
      fs.writeFileSync(corruptDbPath, 'not-a-valid-sqlite-database');
      await runtime.unregisterAgentAndWait('agy-0');
      await runtime.prepareAgent({ agentId: 'agy-0', provider: 'agy', executable, providerHomePath: homes[0], cwd: root,
        configDir: path.join(root, 'config'), approvalMode: 'approve', farmingSystemPrompt: 'native bootstrap',
        sessionId: sessions[0].sessionId, historyMode: 'load', capabilityRuntimeEpoch: 'epoch-sched-stop' });
      const unresolvedRelease = await runtime.retainAgent('agy-0', false);
      assert.equal(unresolvedRelease.retained, false, 'failed initial SQLite hydration must prevent non-forced idle release');
    } finally {
      fs.writeFileSync(corruptDbPath, savedDbBytes);
    }

    fs.writeFileSync(path.join(homes[1], 'omit-default'), '');
    await assert.rejects(prepare('unsupported', homes[1]), /did not advertise permission mode bypassPermissions/);
    console.log('Native Antigravity ACP lifecycle and dynamic catalog tests passed');
  } finally { await runtime.dispose(); fs.rmSync(root,{recursive:true,force:true}); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

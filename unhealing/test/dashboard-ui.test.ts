import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFieldValue, activityBuckets, readView, viewUrl, renderPanel, renderLogin, type DashboardModel } from '../src/services/dashboard-ui.js';
const model:DashboardModel={guildName:'<script>bad</script>',memberCount:12,csrf:'test',view:'security',settings:{security:{enabled:true,nukeChannelDeletes:3,channelDeleteWindowSec:20,punishNukers:'strip'},moderation:{},welcome:{title:'Welcome',channelId:null},economy:{},casino:{},leveling:{},tickets:{}},allowedSecurity:['enabled','nukeChannelDeletes','channelDeleteWindowSec','punishNukers'],permissions:[],backupAt:null,trusted:0,locked:false,music:{connected:0,total:2},incidents:[]};
test('dashboard navigation accepts only fixed views',()=>{assert.equal(readView('security'),'security');assert.equal(readView('https://evil.test'),'overview');assert.equal(readView(null),'overview');assert.equal(viewUrl('music'),'/dashboard?view=music');});
test('typed form values preserve numbers, booleans, IDs and templates',()=>{assert.equal(parseFieldValue('3','json'),3);assert.equal(parseFieldValue('false','json'),false);assert.equal(parseFieldValue('123456789012345678','nullable-text'),'123456789012345678');assert.equal(parseFieldValue('','nullable-text'),null);assert.equal(parseFieldValue('Welcome {user}','text'),'Welcome {user}');assert.throws(()=>parseFieldValue('no','json'));});
test('dashboard escapes user content and renders CSRF-protected forms',()=>{const html=renderPanel(model);assert.ok(!html.includes('<script>bad</script>'));assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));assert.match(html,/name="csrf" value="test"/);assert.match(html,/name="key" value="nukeChannelDeletes"/);assert.match(html,/value="&quot;strip&quot;" selected/);assert.match(renderLogin('<bad>'),/&lt;bad&gt;/);});
test('music and incident views use current data rather than placeholder statistics',()=>{const music=renderPanel({...model,view:'music'});assert.match(music,/No music nodes are connected/);assert.match(renderPanel({...model,view:'incidents'}),/No recorded incidents/);});

test('guardian overview reflects actual state and safe navigation',()=>{
 const html=renderPanel({...model,view:'overview',permissions:[{label:'Manage roles',ok:true},{label:'Moderate members',ok:false}]});
 assert.match(html,/1\/2 required permissions/);assert.match(html,/Guardian permissions/);assert.match(html,/Module launcher/);assert.match(html,/latest available 20 records/);assert.match(html,/Music nodes/);assert.ok(!html.includes('<script>'));
 assert.match(renderPanel({...model,view:'overview',settings:{...model.settings,security:{...model.settings.security,enabled:false}}}),/Protection is paused/);
});

test('incident chart counts only actual UTC records in the window',()=>{
 const base={kind:'test',actor:null,attributed:false,response:'logged'};
 const rows=[{...base,at:'2026-12-23 00:00:00',severity:'high'},{...base,at:'2026-12-23 12:00:00',severity:'medium'},{...base,at:'2026-12-17 00:00:00',severity:'low'},{...base,at:'2026-12-16 23:59:59',severity:'high'},{...base,at:'2026-12-24 00:00:00',severity:'high'}];
 const days=activityBuckets(rows,Date.parse('2026-12-23T13:00:00Z'));
 assert.equal(days.length,7);assert.deepEqual(days[6],{day:'2026-12-23',high:1,medium:1,other:0});assert.equal(days[0].other,1);assert.equal(days.reduce((n,d)=>n+d.high+d.medium+d.other,0),3);
});

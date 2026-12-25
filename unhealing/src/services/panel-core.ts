/** Presentation only. Do not use these helpers to authorize or mutate settings. */
export const PANEL_SECTIONS: Record<string, {label: string; description: string; icon: string}> = {
  security:{label:'Guardian',description:'Anti-raid and anti-nuke settings',icon:'🛡️'},
  moderation:{label:'Moderation',description:'Staff actions and logging',icon:'⚖️'},
  welcome:{label:'Welcome & access',description:'Member messages and verification',icon:'👋'},
  economy:{label:'Economy',description:'Virtual currency settings',icon:'💎'},
  leveling:{label:'Leveling',description:'Experience and role rewards',icon:'📈'},
  tickets:{label:'Support',description:'Private tickets and categories',icon:'🎫'},
};
const clean = (s:string)=>s.replace(/[\r\n\t]+/g,' ').replace(/[\x00-\x1f\x7f]/g,'').replace(/`/g,'ˋ').replace(/@/g,'＠');
export function panelSettingValue(v:unknown, max=150):string {
  if(v===true)return 'On';
  if(v===false)return 'Off';
  if(v===null||v===undefined||v==='')return 'Not set';
  const raw=typeof v==='string'?v:JSON.stringify(v)??String(v);
  const s=clean(raw);
  return s.length>max?s.slice(0,max-1)+'…':s;
}
export function settingsSnapshot(values:Record<string,unknown>, limit=3500):string {
  let result='';
  const entries=Object.entries(values);
  for(let i=0;i<entries.length;i++){
    const [key,value]=entries[i]!;
    const line=`\`${clean(key)}\`  ·  \`${panelSettingValue(value)}\``;
    if(result.length+line.length+100>limit){result+=`\n-# ${entries.length-i} more setting(s). Use the owner web dashboard for full values.`;break;}
    result+=(result?'\n':'')+line;
  }
  return result||'No settings available.';
}
const categoryHints:Record<string,string>={
 'General Support':'Questions or assistance', 'Report a Member':'Report a rule violation', 'Ban Appeal':'Request a review of a ban', 'Staff Application':'Apply to join the staff team', 'Report Staff':'Privately report a staff concern', 'Bot Issues':'Report a bot error or feature issue', Partnership:'Discuss a partnership', Other:'Any other request'
};
export function categoryHint(label:string):string|undefined {return Object.hasOwn(categoryHints,label)?categoryHints[label]:undefined;}
export function panelHeading(title:string):string {return '## '+(title.trim().replace(/[\r\n]+/g,' ').slice(0,200)||'UNHEALING');}

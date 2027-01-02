import { ApplicationIntegrationType, InteractionContextType, PermissionFlagsBits as P, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import { buildCommand } from './index.js';
import { direct, grouped } from './shortcut-core.js';
/** Copy the canonical command schema, so required options, bounds and choices stay identical. */
export function buildShortCommands():RESTPostAPIChatInputApplicationCommandsJSONBody[]{
  const original=buildCommand().toJSON();
  const context={integration_types:[ApplicationIntegrationType.GuildInstall],contexts:[InteractionContextType.Guild]};
  const findGroup=(name:string)=>{
    const g=original.options?.find(o=>o.type===2&&o.name===name);
    if(!g||g.type!==2)throw new Error('Missing shortcut group: '+name);
    return g;
  };
  // These are discoverability defaults only; the actual handlers still enforce every permission.
  const permissionDefaults:Record<string,bigint>={starboard:P.Administrator,embed:P.ManageMessages,sticky:P.ManageMessages,autoresponder:P.Administrator,staffstats:P.ModerateMembers,note:P.ModerateMembers,jail:P.ModerateMembers,unjail:P.ModerateMembers,schedule:P.Administrator,automation:P.Administrator,access:P.Administrator,sentinel:P.ManageGuild,rollback:P.Administrator,analytics:P.ManageGuild,serverstats:P.ManageGuild,say:P.ManageMessages,servercheck:P.Administrator,permissions:P.ManageRoles,backup:P.Administrator,ban:P.BanMembers,unban:P.BanMembers,kick:P.KickMembers,timeout:P.ModerateMembers,untimeout:P.ModerateMembers,warn:P.ModerateMembers,warnings:P.ModerateMembers,clearwarnings:P.ModerateMembers,cases:P.ModerateMembers,purge:P.ManageMessages,slowmode:P.ManageChannels,security:P.ManageGuild,incidents:P.ManageGuild,lockdown:P.Administrator,unlock:P.Administrator,dashboard:P.Administrator,web:P.Administrator,welcome:P.ManageGuild,announce:P.ManageGuild};
  const defaults=(name:string)=>Object.hasOwn(permissionDefaults,name)?{default_member_permissions:permissionDefaults[name].toString()}:{};
  const commands:RESTPostAPIChatInputApplicationCommandsJSONBody[]=[];
  for(const [name,[group,action]] of Object.entries(direct)){
    const source=(findGroup(group).options??[]).find(o=>o.name===action);
    if(!source)throw new Error('Missing shortcut handler: '+group+'/'+action);
    const options=source.options??[];
    commands.push({...context,...defaults(name),name,description:source.description,options:name==='timeout'?options.map(o=>o.name==='minutes'?{type:3 as const,name:'duration',description:'10m, 2h, 7d or 28d',required:true,max_length:12}:o):options});
  }
  for(const [name,actions] of Object.entries(grouped)){
    const source=findGroup(name);
    const options=(source.options??[]).filter(o=>(actions as readonly string[]).includes(o.name));
    if(options.length!==actions.length)throw new Error('Missing shortcut subcommand: '+name);
    commands.push({...context,...defaults(name),name,description:source.description,options});
  }
  commands.push({...context,name:'staff',description:'Open your private interactive staff terminal'});
  return commands;
}

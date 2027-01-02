import {PermissionFlagsBits as P,type Guild,type GuildMember,type Role} from 'discord.js';
import {prisma} from '../db.js';
import {getSettings,invalidate,levelingSchema} from '../config/settings.js';
import {UserError} from '../utils/errors.js';
import {log} from '../utils/logger.js';
import {normalizeRewards,rewardIds,safeRolePermissionNames,type Reward} from './control-core.js';
const safeMask=safeRolePermissionNames.reduce((mask,key)=>mask|((P as unknown as Record<string,bigint>)[key]??0n),0n);
export function safeMemberRole(g:Guild,role:Role|null|undefined){
 const me=g.members.me;
 return !!(role&&me&&role.id!==g.id&&!role.managed&&role.position<me.roles.highest.position&&me.permissions.has(P.ManageRoles)&&(role.permissions.bitfield&~safeMask)===0n&&g.channels.cache.every(c=>c.isThread()||((c.permissionOverwrites.cache.get(role.id)?.allow.bitfield??0n)&~safeMask)===0n));
}
export function requireSafeRole(g:Guild,role:Role|null|undefined){if(!safeMemberRole(g,role))throw new UserError('Choose an existing non-staff role below the bot. Managed roles, @everyone and roles with elevated permissions are blocked.');}
export async function replaceRewards(g:Guild,edit:(rows:Reward[])=>Reward[]){
 // Serialize updates with the same guild configuration row, preserving all other settings.
 for(let n=0;n<4;n++)try{
  const next=await prisma.$transaction(async tx=>{const row=await tx.guildConfig.findUnique({where:{guildId:g.id}});const old=levelingSchema.parse(row?.leveling??{});const roleRewards=normalizeRewards(edit(old.roleRewards));for(const r of roleRewards)if(!old.roleRewards.some(x=>x.level===r.level&&x.roleId===r.roleId))requireSafeRole(g,g.roles.cache.get(r.roleId));const leveling=levelingSchema.parse({...old,roleRewards});await tx.guildConfig.upsert({where:{guildId:g.id},create:{guildId:g.id,leveling},update:{leveling}});return roleRewards;},{isolationLevel:'Serializable'});invalidate(g.id);return next;
 }catch(err){if(n<3&&(err as {code?:string}).code==='P2034')continue;throw err;}
 throw new Error('Unable to save level rewards');
}
export async function syncRewardRoles(member:GuildMember,level:number,rows?:Reward[]){
 if(member.user.bot)return {added:0,blocked:0};const g=member.guild,s=rows??(await getSettings(g.id)).leveling.roleRewards;let added=0,blocked=0;
 for(const id of rewardIds(s,level)){if(member.roles.cache.has(id))continue;const role=g.roles.cache.get(id);if(!safeMemberRole(g,role)){blocked++;continue;}try{await member.roles.add(id,'OVERHYPE level reward');added++;}catch(err){blocked++;log.warn('level reward could not be assigned',{guild:g.id,role:id,err});}}
 return {added,blocked};
}

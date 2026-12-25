import { EmbedBuilder } from 'discord.js';

export const BRAND = 'UNHEALING';
export const TAGLINE = 'YOUR SERVER. OUR PROTECTION.';
export const COLORS = { base: 0xff459a, ok: 0x66e6b6, warn: 0xffcd81, danger: 0xff657c } as const;
export const CURRENCY = 'Shards';
export const VERSION = 'V6';
export const MODULE_COLORS = { audio:0x4de8f5, support:0xff459a, community:0xc59bff, identity:0x77baff, economy:0xffcf85, arcade:0xbc92ff, guardian:0xff819d, control:0x87c6ff, social:0xff94d5 } as const;
export function moduleColor(section:string):number {
 const s=section.toLowerCase();
 if(/audio|music/.test(s))return MODULE_COLORS.audio;
 if(/support|ticket/.test(s))return MODULE_COLORS.support;
 if(/guardian|security|moderation/.test(s))return MODULE_COLORS.guardian;
 if(/command center|control center/.test(s))return MODULE_COLORS.control;
 if(/economy|wallet/.test(s))return MODULE_COLORS.economy;
 if(/arcade|casino/.test(s))return MODULE_COLORS.arcade;
 if(/member\s*\/|leveling|profile/.test(s))return MODULE_COLORS.identity;
 if(/social|interaction/.test(s))return MODULE_COLORS.social;
 if(/community|welcome|verification/.test(s))return MODULE_COLORS.community;
 return COLORS.base;
}
/** Presentation only; explicit success, warning and danger colors are never overridden. */
export function embed(title:string,description?:string,tone:keyof typeof COLORS='base'){
 const e=new EmbedBuilder().setColor(tone==='base'?moduleColor(title):COLORS[tone]).setAuthor({name:'UNHEALING / AFTERHOURS'}).setTitle(title.slice(0,256)||BRAND).setFooter({text:'UNHEALING  /  AFTERHOURS  /  '+VERSION});
 if(description)e.setDescription(description);
 return e;
}
export function sectionEmbed(section:string,title:string,description?:string,tone:keyof typeof COLORS='base'){
 const e=embed(title,description,tone).setAuthor({name:'UNHEALING  /  '+section.toUpperCase()});
 if(tone==='base')e.setColor(moduleColor(section));
 return e;
}
export const fmt=(n:bigint|number)=>BigInt(n).toLocaleString('en-US');

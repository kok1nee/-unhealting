import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EmbedBuilder } from 'discord.js';
/** The asset is bundled; there is no network or remote image dependency. */
export function panelArt(e:EmbedBuilder,kind:'command'|'control',enabled:boolean){
 const name=kind+'.png',file=fileURLToPath(new URL('../../assets/panels/'+name,import.meta.url));
 if(!enabled||!existsSync(file))return {embeds:[e]};
 return {embeds:[new EmbedBuilder(e.toJSON()).setImage('attachment://'+name)],files:[{attachment:file,name}]};
}

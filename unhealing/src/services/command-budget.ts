/** Discord counts names, descriptions and choice values recursively (not JSON punctuation).
 * UTF-16 length is conservative for non-BMP text. No schema fields except descriptions
 * are changed, and only a command that actually exceeds our safety budget is shortened.
 */
type Node = Record<string, unknown>;
const record = (x: unknown): x is Node => !!x && typeof x === 'object' && !Array.isArray(x);
function field(node: Node, key: string): number {
  const v = node[key];
  const local = node[key + '_localizations'];
  const lengths = record(local) ? Object.values(local).filter((s):s is string=>typeof s==='string').map(s=>s.length) : [];
  return Math.max(typeof v === 'string' || typeof v === 'number' ? String(v).length : 0, 0, ...lengths);
}
export function commandSize(command: unknown): number {
  if (!record(command)) return 0;
  return field(command,'name') + field(command,'description') + field(command,'value') +
    (Array.isArray(command.options) ? command.options.reduce((n:number,c:unknown)=>n+commandSize(c),0) : 0) +
    (Array.isArray(command.choices) ? command.choices.reduce((n:number,c:unknown)=>n+commandSize(c),0) : 0);
}
function shorten(text:string, limit:number):string {
  const chars = Array.from(text);
  if (text.length <= limit) return text;
  let result = '';
  for (const c of chars) { if (result.length+c.length>limit) break; result+=c; }
  const boundary = result.lastIndexOf(' ');
  if (boundary >= limit/2) result=result.slice(0,boundary);
  return result.trim() || 'Use';
}
function trimDescriptions(node:unknown, limit:number):void {
  if (!record(node)) return;
  if (typeof node.description === 'string' && node.description.length > limit) node.description=shorten(node.description,limit);
  if (record(node.description_localizations)) {
    for (const [lang,value] of Object.entries(node.description_localizations)) {
      if (typeof value === 'string' && value.length>limit) node.description_localizations[lang]=shorten(value,limit);
    }
  }
  if(Array.isArray(node.options)) for(const child of node.options) trimDescriptions(child,limit);
}
export function fitCommand<T extends object>(command:T):T {
  const budget=7900;
  if(commandSize(command)<=budget) return command;
  for(const limit of [48,32,24,16,8,3]) {
    const copy=structuredClone(command);
    trimDescriptions(copy,limit);
    if(commandSize(copy)<=budget) return copy;
  }
  throw new Error('Slash command exceeds registration budget even after shortening descriptions: '+(record(command)?String(command.name):'unknown')+' ('+commandSize(command)+' characters)');
}

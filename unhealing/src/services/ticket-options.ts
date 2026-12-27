import { categoryHint } from './panel-core.js';
export const DEFAULT_TICKET_CHOICES = ['General Support', 'Report a Member', 'Ban Appeal', 'Staff Application', 'Partnership', 'Other'] as const;
export const DEFAULT_TICKET_TITLE = 'How can we assist you?';
export const DEFAULT_TICKET_MESSAGE = 'Select a category below to open a private ticket.';

export function validTicketChoices(choices: readonly string[]): boolean {
  return choices.length >= 1 && choices.length <= 10 && choices.every(c => c.trim() === c && c.length >= 1 && c.length <= 80 && !/[\r\n\t]/.test(c))
    && new Set(choices.map(c => c.toLowerCase())).size === choices.length;
}

export function parseTicketChoices(raw: string): string[] | null {
  if (raw.trim().toLowerCase() === 'default') return [...DEFAULT_TICKET_CHOICES];
  const labels = raw.split(',').map(c => c.trim());
  return validTicketChoices(labels) ? labels : null;
}

const icons: Record<string, string> = {
  'General Support': '🎫', 'Report a Member': '🚨', 'Ban Appeal': '⚖️',
  'Staff Application': '🛡️', Partnership: '🤝', Other: '❓',
};
export function ticketChoiceOptions(choices: readonly string[]) {
  return choices.map(label => ({ label, value: label, ...(categoryHint(label)?{description:categoryHint(label)}:{}), ...(Object.hasOwn(icons, label) ? { emoji: { name: icons[label] } } : {}) }));
}

/** Disabled options stay configured, but cannot be selected to open a new ticket. */
export function activeTicketChoices(choices:readonly string[],disabled:readonly string[]):string[]{
  return choices.filter(c=>!disabled.includes(c));
}
export function setTicketChoiceState(choices:readonly string[],disabled:readonly string[],label:string,enabled:boolean):string[]{
  if(!choices.includes(label))throw new Error('Unknown ticket category');
  const next=new Set(disabled.filter(c=>choices.includes(c)));
  if(enabled)next.delete(label);else next.add(label);
  return choices.filter(c=>next.has(c));
}

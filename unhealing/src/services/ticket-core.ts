/** Ticket reasons are persisted separately from category and chat history. */
export const MIN_REASON=5, MAX_REASON=1000;
export const OPEN_PREFIX='tk:openreason:', CLOSE_PREFIX='tk:closereason:';
export const normalizeReason=(s:string):string|null=>{const v=s.trim();return v.length>=MIN_REASON&&v.length<=MAX_REASON?v:null;};
export const openModalId=(category:string)=>OPEN_PREFIX+category;
export const closeModalId=(channelId:string)=>CLOSE_PREFIX+channelId;
export function parseTicketModal(id:string){
 if(id.startsWith(OPEN_PREFIX)){const category=id.slice(OPEN_PREFIX.length);return category&&category.length<=80?{kind:'open' as const,category}:null;}
 if(id.startsWith(CLOSE_PREFIX)){const channelId=id.slice(CLOSE_PREFIX.length);return /^\d{15,25}$/.test(channelId)?{kind:'close' as const,channelId}:null;}
 return null;
}
export const reasonOrLegacy=(s:string|null|undefined)=>s??'Not recorded (legacy ticket)';
export const canCloseTicket=(openerId:string,actorId:string,staff:boolean)=>openerId===actorId||staff;
export interface TicketSummary {number:number;subject:string;openerId:string;assigneeId:string|null;openReason:string|null;closeReason:string|null;closedBy:string|null;createdAt:Date;closedAt:Date|null;status:string;}
export function transcriptHeader(t:TicketSummary){return [
 `UNHEALING / PRIVATE SUPPORT RECORD`, `Ticket #${t.number}`, `Category: ${t.subject||'General support'}`,
 `Opened by: ${t.openerId}`, `Opened: ${t.createdAt.toISOString()}`, `Assigned staff: ${t.assigneeId??'Unassigned'}`,
 `Opening reason: ${reasonOrLegacy(t.openReason)}`, `Closed by: ${t.closedBy??'Unknown'}`, `Closed: ${t.closedAt?.toISOString()??'Unknown'}`,
 `Closing reason: ${reasonOrLegacy(t.closeReason)}`, '', '--- Conversation (up to 300 latest messages, oldest first) ---',''
 ].join('\n');}

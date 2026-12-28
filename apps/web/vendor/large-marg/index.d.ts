interface Execution { model?: string|null; tier?: string|null }
interface Message { role: 'user'|'assistant'; content: string; execution?: Execution }
export function mountChat(node: HTMLElement, options: {
 title: string; greeting: string; placeholder: string; features: {game:boolean;quickReplies?:boolean;toolActivity?:boolean;modelFooter?:boolean}; messages: Message[];
 onNew():void; onBusy(value:boolean):void;
 transport(turn:{message:string;history:Message[];quickReply:boolean;signal:AbortSignal}):AsyncIterable<{type:'text';text:string}|{type:'input_request';question:string;choices?:string[]}|{type:'tool';name:string;label?:string;failed?:boolean}|{type:'done';execution?:Execution}>;
}): {destroy():void;load(options:{messages:Message[]}):void;getDraft():string;setDraft(value:string):void};

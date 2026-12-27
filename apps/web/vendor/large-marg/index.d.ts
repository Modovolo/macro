interface Message { role: 'user'|'assistant'; content: string }
export function mountChat(node: HTMLElement, options: {
 title: string; greeting: string; placeholder: string; features: {game:boolean;quickReplies?:boolean}; messages: Message[];
 onNew():void; onBusy(value:boolean):void;
 transport(turn:{message:string;history:Message[];quickReply:boolean;signal:AbortSignal}):AsyncIterable<{type:'text';text:string}|{type:'input_request';question:string;choices?:string[]}|{type:'done'}>;
}): {destroy():void;load(options:{messages:Message[]}):void;getDraft():string;setDraft(value:string):void};

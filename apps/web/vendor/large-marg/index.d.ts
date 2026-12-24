interface Message { role: 'user'|'assistant'; content: string }
export function mountChat(node: HTMLElement, options: {
 title: string; greeting: string; placeholder: string; features: {game:boolean}; messages: Message[];
 onNew():void; onBusy(value:boolean):void;
 transport(turn:{message:string;history:Message[];signal:AbortSignal}):AsyncIterable<{type:'text';text:string}|{type:'done'}>;
}): {destroy():void;load(options:{messages:Message[]}):void;getDraft():string;setDraft(value:string):void};

// Synthetic preceding response/thinking text for the PTY layout gate. No model
// provider is involved; the main tool-row integration test uses Pi's real row.
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
export default function fixture(pi:ExtensionAPI){
  pi.registerCommand("inline-card-context",{
    description:"Test fixture only",
    handler:async()=>{pi.sendMessage({customType:"inline-card-context",content:"AGENT_RESPONSE_ABOVE_CARD\nTHINKING_ABOVE_CARD",display:true},{triggerTurn:false})},
  });
}

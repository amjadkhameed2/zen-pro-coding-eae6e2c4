import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useServerFn } from "@tanstack/react-start";
import { listChatMessages, sendChatMessage } from "@/lib/chat.functions";
import { recodeFromChat } from "@/lib/coding.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Send, Loader2, User, Sparkles, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type ChatMsg = { id: string; role: string; content: string; created_at?: string };

export function ChatPanel({ caseId }: { caseId: string }) {
  const listFn = useServerFn(listChatMessages);
  const sendFn = useServerFn(sendChatMessage);
  const recodeFn = useServerFn(recodeFromChat);
  const qc = useQueryClient();
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const { data: messages = [] } = useQuery<ChatMsg[]>({
    queryKey: ["chat", caseId],
    queryFn: () => listFn({ data: { caseId } }),
  });

  const send = useMutation({
    mutationFn: (message: string) => sendFn({ data: { caseId, message } }),
    onMutate: async (message: string) => {
      await qc.cancelQueries({ queryKey: ["chat", caseId] });
      const prev = qc.getQueryData<ChatMsg[]>(["chat", caseId]) ?? [];
      const optimistic: ChatMsg = {
        id: `temp-${Date.now()}`,
        role: "user",
        content: message,
        created_at: new Date().toISOString(),
      };
      qc.setQueryData<ChatMsg[]>(["chat", caseId], [...prev, optimistic]);
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["chat", caseId], ctx.prev);
      toast.error(e.message);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["chat", caseId] });
      setTimeout(() => taRef.current?.focus(), 50);
    },
  });

  const recode = useMutation({
    mutationFn: () => recodeFn({ data: { caseId } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["case", caseId] });
      await qc.refetchQueries({ queryKey: ["case", caseId] });
      toast.success("Coding tab updated from chat feedback.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, send.isPending]);
  useEffect(() => {
    taRef.current?.focus();
  }, []);

  const submit = () => {
    const t = input.trim();
    if (!t || send.isPending) return;
    setInput("");
    send.mutate(t);
  };

  return (
    <Card className="overflow-hidden">
      <CardContent className="p-0">
        <div className="flex items-center gap-2 border-b bg-muted/40 px-6 py-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-slate-700 text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <h3 className="text-sm font-semibold">AI Coding Chat</h3>
          <Button
            onClick={() => recode.mutate()}
            disabled={recode.isPending || messages.length === 0}
            variant="outline"
            size="sm"
            className="ml-auto h-8 gap-1.5"
            title="Apply this chat's feedback to the Coding tab"
          >
            {recode.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {recode.isPending ? "Updating…" : "Update Coding Tab"}
          </Button>
        </div>

        <div className="max-h-[60vh] min-h-[420px] space-y-4 overflow-y-auto p-6">
          {messages.length === 0 && !send.isPending && (
            <div className="mx-auto max-w-md rounded-xl border border-dashed bg-muted/30 p-6 text-center">
              <Sparkles className="mx-auto mb-2 h-5 w-5 text-primary" />
              <p className="text-sm text-muted-foreground">
                Ask about this case — challenge codes, request recoding, retrieve evidence, or
                discuss documentation gaps.
              </p>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "flex-row-reverse" : ""}`}>
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
              >
                {m.role === "user" ? (
                  <User className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
              </div>
              <div
                className={
                  m.role === "user"
                    ? "max-w-[75%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-sm"
                    : "max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm leading-relaxed"
                }
              >
                {m.content}
              </div>
            </div>
          ))}
          {send.isPending && (
            <div className="flex gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="flex items-center gap-2 rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking…
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
        <div className="border-t bg-card p-3">
          <div className="flex items-end gap-2">
            <Textarea
              ref={taRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Ask about codes, request re-coding, request evidence…"
              className="min-h-[44px] resize-none"
              rows={1}
            />
            <Button onClick={submit} disabled={!input.trim() || send.isPending} size="icon">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

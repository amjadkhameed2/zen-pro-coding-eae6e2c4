import { Card, CardContent } from "@/components/ui/card";

export function ExtractedPanel({
  extracted,
}: {
  extracted: { data: unknown; version: number; created_at: string } | null;
}) {
  if (!extracted) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          No extracted data yet. Upload documents and run coding to extract clinical facts.
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="p-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Structured clinical data</h3>
          <span className="text-xs text-muted-foreground">
            v{extracted.version} · {new Date(extracted.created_at).toLocaleString()}
          </span>
        </div>
        <pre className="max-h-[70vh] overflow-auto rounded-md bg-muted p-4 text-xs leading-relaxed">
          {JSON.stringify(extracted.data, null, 2)}
        </pre>
      </CardContent>
    </Card>
  );
}

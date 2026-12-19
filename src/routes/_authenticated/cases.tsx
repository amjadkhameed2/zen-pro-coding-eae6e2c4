import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/cases")({
  head: () => ({
    meta: [
      { title: "Case Center — ZenPro Coding" },
      { name: "description", content: "Browse medical coding cases and review uploaded records." },
      { property: "og:title", content: "Case Center — ZenPro Coding" },
      {
        property: "og:description",
        content: "Browse medical coding cases and review uploaded records.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CasesLayout,
});

function CasesLayout() {
  return <Outlet />;
}

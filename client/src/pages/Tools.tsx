import { PageHead } from "@/components/page/PageParts";
import { TOOLS, ToolList } from "@/components/page/ToolList";

export default function Tools() {
  return (
    <div className="page">
      <PageHead title="Tools">For the parts of a trip that aren't the plan.</PageHead>
      <ToolList items={TOOLS} />
    </div>
  );
}

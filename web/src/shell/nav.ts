/** Five top-level places; every page keeps the URL it had before. */
export interface NavGroup {
  label: string;
  links: [path: string, label: string][];
}
export const groups: NavGroup[] = [
  {
    label: "Today",
    links: [
      ["/", "Overview"],
      ["/heats", "Heats"],
      ["/actions", "Actions"],
      ["/advisor", "Advisor"],
    ],
  },
  { label: "Factory lab", links: [["/lab", "Factory lab"]] },
  {
    label: "Plan and prove",
    links: [
      ["/scheduler", "Scheduler"],
      ["/savings", "Savings"],
      ["/carbon", "Carbon"],
    ],
  },
  {
    label: "Invest",
    links: [
      ["/impact", "Impact"],
      ["/decarbonise", "Decarbonise"],
      ["/xray", "Energy X-Ray"],
      ["/portfolio", "Portfolio"],
    ],
  },
  { label: "Evidence", links: [["/evidence", "Evidence"]] },
];
const clean = (path: string) => path.replace(/\/+$/, "") || "/";
export const groupOf = (path: string) =>
  groups.find((g) => g.links.some(([p]) => p === clean(path)));
export const pageName = (path: string) =>
  groups.flatMap((g) => g.links).find(([p]) => p === clean(path))?.[1];

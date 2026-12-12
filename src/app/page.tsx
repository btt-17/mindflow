import { connection } from "next/server";
import { Workspace } from "@/components/workspace";
import { readConfig } from "@/lib/config.mjs";

export default async function Home() {
  await connection();
  readConfig();
  return <Workspace />;
}

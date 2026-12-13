import { z } from "zod";
import { edgeRelations, nodeKinds, nodeStatuses } from "./graph";

const id = z.uuid();
export { id as graphId };
const tempId = z.string().regex(/^tmp:[A-Za-z0-9_-]{1,64}$/);
const reference = z.union([id, tempId]);
const version = z.int().positive();
const revision = z.int().nonnegative();
const title = z.string().trim().min(1).max(160).refine((value) => !value.includes("\0"));
const summary = z.string().max(8000);
const kind = z.enum(nodeKinds);
const status = z.enum(nodeStatuses);
const sourceMessageIds = z.array(id).max(20).optional();

const updateNode = z.strictObject({
  type: z.literal("update_node"),
  id,
  expectedVersion: version,
  fields: z.strictObject({
    title: title.optional(),
    summary: summary.optional(),
    kind: kind.optional(),
    status: status.optional(),
    verification: z.enum(["verified", "unverified"]).nullable().optional(),
  }),
  sourceMessageIds,
}).refine(({ fields, sourceMessageIds }) => Object.values(fields).some((value) => value !== undefined) || !!sourceMessageIds?.length);

export const graphOperation = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create_node"),
    tempId, title, summary, kind, status, sourceMessageIds,
  }),
  updateNode,
  z.strictObject({
    type: z.literal("create_edge"),
    tempId,
    source: reference,
    target: reference,
    relation: z.enum(edgeRelations),
    rationale: z.string().max(2000),
  }),
  z.strictObject({ type: z.literal("remove_edge"), id, expectedVersion: version }),
  z.strictObject({ type: z.literal("archive_node"), id, expectedVersion: version }),
  z.strictObject({
    type: z.literal("merge_nodes"),
    sourceId: id,
    targetId: id,
    expectedVersions: z.strictObject({ source: version, target: version }),
  }),
  z.strictObject({
    type: z.literal("move_node"),
    id,
    expectedVersion: version,
    x: z.number(),
    y: z.number(),
    pinned: z.boolean(),
  }),
]);

export const graphOperationsRequest = z.strictObject({
  baseRevision: revision,
  requestId: id,
  operations: z.array(graphOperation).max(20),
});

export const graphEventRecord = z.strictObject({
  id,
  projectId: id,
  revision: version,
  requestId: id,
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  actorType: z.enum(["user", "agent"]),
  actorUserId: id,
  turnId: id.nullable(),
  operations: z.array(z.json()),
  inverse: z.array(z.json()),
  createdAt: z.string(),
});

export type GraphOperation = z.infer<typeof graphOperation>;
export type GraphOperationsRequest = z.infer<typeof graphOperationsRequest>;
export type GraphEvent = z.infer<typeof graphEventRecord>;

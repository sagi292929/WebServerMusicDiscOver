export const indexMapping = {
  mappings: {
    properties: {
      es_id: { type: "keyword" },
      name: { type: "text", fields: { keyword: { type: "keyword" } } },
      sqlite_id: { type: "integer" },
      born_in: { type: "text" },
      former_bands: { type: "text" },
    },
  },
} as const;

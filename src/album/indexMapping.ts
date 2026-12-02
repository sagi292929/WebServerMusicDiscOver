export const albumIndexMapping = {
  mappings: {
    properties: {
      es_id: { type: "keyword" },
      name: { type: "text", fields: { keyword: { type: "keyword" } } },
      band: { type: "text", fields: { keyword: { type: "keyword" } } },
      year: { type: "integer" },
      length_minutes: { type: "keyword" },
    },
  },
} as const;

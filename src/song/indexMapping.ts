export const songIndexMapping = {
  mappings: {
    properties: {
      es_id: { type: "keyword" },
      sqlite_id: { type: "integer" },
      name: { type: "text", fields: { keyword: { type: "keyword" } } },
      band_name: { type: "text", fields: { keyword: { type: "keyword" } } },
      year: { type: "integer" },
    },
  },
} as const;

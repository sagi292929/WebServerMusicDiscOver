export const bandIndexMapping = {
  mappings: {
    properties: {
      id: { type: "keyword" },
      name: { type: "text", fields: { keyword: { type: "keyword" } } },
      active_years: { type: "integer" },
      inserted_at: { type: "date" },
    },
  },
} as const;

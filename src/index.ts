#!/usr/bin/env node
/**
 * MCP server for Home Depot Canada (homedepot.ca).
 *
 * Tools:
 *   - hd_search: product search / listings
 *   - hd_product: full product card by SKU (+ store/online stock)
 *   - hd_store_availability: per-store stock of a SKU across nearby stores
 *   - hd_stores: store directory / nearest stores by postal code
 *
 * More tools (suggestions, categories) to follow.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { search, SORTS } from "./search.js";
import { getProduct, getStoreAvailability, DEFAULT_STORE } from "./product.js";
import { getStores } from "./stores.js";
import { HDError } from "./hd.js";

/** Wrap a tool body so HDError (and anything else) becomes a clean MCP error result. */
async function toolResult(fn: () => Promise<unknown>) {
  try {
    const data = await fn();
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  } catch (err) {
    const msg = err instanceof HDError ? err.message : String(err);
    return { isError: true, content: [{ type: "text" as const, text: msg }] };
  }
}

const server = new McpServer({
  name: "mcp-homedepot",
  version: "0.1.0",
});

server.registerTool(
  "hd_search",
  {
    title: "Search Home Depot Canada",
    description:
      "Search Home Depot Canada (homedepot.ca) for products by keyword. " +
      "Returns matching products with SKU, name, brand, model, price, rating, " +
      "online stock, URL and image, plus the total result count, available " +
      "filters (facets) and sort options. Use `page` to paginate.",
    inputSchema: {
      query: z.string().min(1).describe("Search keyword, e.g. 'cordless drill', 'paint roller'."),
      storeId: z
        .string()
        .optional()
        .describe("Store id for store-specific stock/pricing. Default 9999 (national)."),
      lang: z.enum(["en", "fr"]).optional().describe("Response language. Default 'en'."),
      sort: z
        .enum(SORTS)
        .optional()
        .describe("Sort order. Default 'relevance'."),
      page: z.number().int().min(0).optional().describe("0-indexed page number. Default 0."),
      pageSize: z
        .number()
        .int()
        .min(1)
        .max(60)
        .optional()
        .describe("Results per page (1-60). Default 24."),
    },
  },
  (args) => toolResult(() => search(args)),
);

server.registerTool(
  "hd_product",
  {
    title: "Get Home Depot Canada product by SKU",
    description:
      "Fetch the full product card for a Home Depot Canada SKU (product code): " +
      "name, brand, model, description, images, rating/reviews, warranty, categories, " +
      "price, in-store stock with aisle/bay location, online stock, and fulfillment " +
      "options (pickup in store, ship to store, ship to home, express delivery) for a " +
      "given store.",
    inputSchema: {
      sku: z
        .string()
        .min(1)
        .describe("Product SKU / code, e.g. '1001686659' (from hd_search results)."),
      postalCode: z
        .string()
        .optional()
        .describe("Postal code, e.g. 'M5V 2T6'; uses the nearest store (overrides storeId)."),
      storeId: z
        .string()
        .optional()
        .describe(`Store id for store-specific price/stock/aisle. Default ${DEFAULT_STORE}.`),
      lang: z.enum(["en", "fr"]).optional().describe("Response language. Default 'en'."),
    },
  },
  ({ sku, postalCode, storeId, lang }) =>
    toolResult(() => getProduct(sku, { postalCode, storeId, lang })),
);

server.registerTool(
  "hd_store_availability",
  {
    title: "Check Home Depot Canada store availability for a SKU",
    description:
      "Check in-store stock of a Home Depot Canada SKU across a store and its nearby " +
      "stores. Returns, per store: store name, address, phone, coordinates, stock " +
      "level/status, aisle/bay location, and pickup status. Sorted with in-stock " +
      "stores first. Use to answer 'which store has this in stock near me'.",
    inputSchema: {
      sku: z.string().min(1).describe("Product SKU / code, e.g. '1001686659'."),
      postalCode: z
        .string()
        .optional()
        .describe("Postal code, e.g. 'M5V 2T6'; nearby stores are taken around it (overrides storeId)."),
      storeId: z
        .string()
        .optional()
        .describe(`Reference store; nearby stores are taken from it. Default ${DEFAULT_STORE}.`),
      lang: z.enum(["en", "fr"]).optional().describe("Response language. Default 'en'."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Max number of stores to check (1-20). Default 10."),
    },
  },
  ({ sku, postalCode, storeId, lang, limit }) =>
    toolResult(() => getStoreAvailability(sku, { postalCode, storeId, lang, limit })),
);

server.registerTool(
  "hd_stores",
  {
    title: "Home Depot Canada store directory / find stores by postal code",
    description:
      "List Home Depot Canada stores. With `postalCode`, returns stores nearest to it " +
      "first (use to find a store id for hd_product / hd_store_availability). Without " +
      "`postalCode`, returns the full national store directory (all ~183 stores). Each " +
      "store: id, name, address, town, province, postal code, phone, coordinates, URL, " +
      "and fulfillment eligibility (pickup in store / ship to store / ship from store).",
    inputSchema: {
      postalCode: z
        .string()
        .optional()
        .describe("Canadian postal code, e.g. 'M5V 2T6'. Returns nearest stores with distanceKm. Omit to list all stores."),
      latitude: z.number().optional().describe("Latitude (alternative to postalCode for proximity)."),
      longitude: z.number().optional().describe("Longitude (used with latitude)."),
      lang: z.enum(["en", "fr"]).optional().describe("Response language. Default 'en'."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe(
          "Max stores to return. Default 20 for a proximity search, all stores otherwise.",
        ),
    },
  },
  ({ postalCode, latitude, longitude, lang, limit }) =>
    toolResult(() => getStores({ postalCode, latitude, longitude, lang, limit })),
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr is safe for logging; stdout is reserved for the MCP protocol.
  console.error("mcp-homedepot server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

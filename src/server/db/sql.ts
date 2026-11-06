import { getTableName, sql, type Column } from "drizzle-orm";

/**
 * A column reference qualified with its table name. Use it for the outer
 * column in correlated subqueries: Drizzle leaves columns in a select list
 * unqualified, so `p.customer_id = "id"` would bind to the subquery's own id.
 */
export function ref(column: Column) {
  return sql.raw(`"${getTableName(column.table)}"."${column.name}"`);
}

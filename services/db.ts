import * as SQLite from 'expo-sqlite';

export type TaskPriority = 'none' | 'low' | 'medium' | 'high';
export const TASK_PRIORITIES: TaskPriority[] = ['none', 'low', 'medium', 'high'];

export interface LocalTodo {
  id: number;
  date_key: string;  // Format saved as: "YYYY-MM-DD"
  text: string;
  is_completed: number; // 0 = False, 1 = True (SQLite standard numeric booleans)
  priority: TaskPriority;
  scheduled_time: string | null; // Optional 24-hour time, saved as "HH:MM"
}

let dbInstance: SQLite.SQLiteDatabase | null = null;

/**
 * Initializes the database session and registers core data index tables asynchronously.
 */
export async function initializeDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) return dbInstance;

  // Open or dynamically generate the file container on local device storage
  dbInstance = await SQLite.openDatabaseAsync('mind_dump_local.db');

  // Compile active schemas and index boundaries for efficient pattern scans
  await dbInstance.execAsync(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
      date_key TEXT NOT NULL,
      text TEXT NOT NULL,
      is_completed INTEGER DEFAULT 0,
      priority TEXT NOT NULL DEFAULT 'none',
      scheduled_time TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_todos_date ON todos (date_key);
    CREATE INDEX IF NOT EXISTS idx_todos_text ON todos (text);
  `);

  const columns = await dbInstance.getAllAsync<{ name: string }>('PRAGMA table_info(todos);');
  if (!columns.some((column) => column.name === 'priority')) {
    await dbInstance.execAsync("ALTER TABLE todos ADD COLUMN priority TEXT NOT NULL DEFAULT 'none';");
  }
  if (!columns.some((column) => column.name === 'scheduled_time')) {
    await dbInstance.execAsync('ALTER TABLE todos ADD COLUMN scheduled_time TEXT;');
  }
  await dbInstance.execAsync('CREATE INDEX IF NOT EXISTS idx_todos_priority ON todos (priority);');
  await dbInstance.execAsync('CREATE INDEX IF NOT EXISTS idx_todos_scheduled_time ON todos (scheduled_time);');

  return dbInstance;
}

/**
 * GET DATA API: Returns all items for a given calendar block.
 */
export async function getTodosForDate(dateKey: string): Promise<LocalTodo[]> {
  const db = await initializeDatabase();
  return await db.getAllAsync<LocalTodo>(
    `SELECT * FROM todos WHERE date_key = ?
     ORDER BY CASE priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END DESC,
     CASE WHEN scheduled_time IS NULL THEN 1 ELSE 0 END, scheduled_time ASC, id ASC;`,
    [dateKey]
  );
}

/** Returns all tasks for one exact date. Kept separate for clear AI tool semantics. */
export async function getTasksForDate(dateKey: string): Promise<LocalTodo[]> {
  return getTodosForDate(dateKey);
}

/**
 * Returns tasks in an inclusive date range so the assistant can inspect schedule context.
 */
export async function getTasksForDateRange(startDateKey: string, endDateKey: string): Promise<LocalTodo[]> {
  const db = await initializeDatabase();
  return await db.getAllAsync<LocalTodo>(
    `SELECT * FROM todos WHERE date_key >= ? AND date_key <= ?
     ORDER BY date_key ASC, CASE priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END DESC,
     CASE WHEN scheduled_time IS NULL THEN 1 ELSE 0 END, scheduled_time ASC, id ASC;`,
    [startDateKey, endDateKey]
  );
}

/**
 * Returns one task by its database ID, primarily for confirming mutations.
 */
export async function getTaskById(id: number): Promise<LocalTodo | null> {
  const db = await initializeDatabase();
  return await db.getFirstAsync<LocalTodo>(
    'SELECT * FROM todos WHERE id = ?;',
    [id]
  );
}

/**
 * KEYWORD SEARCH API: Scans the entire history database for partial text matches.
 * Allows the AI to look up existing items when the user uses partial descriptions.
 */
export async function searchTasksByKeyword(keyword: string): Promise<LocalTodo[]> {
  const db = await initializeDatabase();
  const matchPattern = `%${keyword}%`;
  return await db.getAllAsync<LocalTodo>(
    `SELECT * FROM todos WHERE text LIKE ?
     ORDER BY date_key DESC, CASE priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END DESC,
     CASE WHEN scheduled_time IS NULL THEN 1 ELSE 0 END, scheduled_time ASC, id ASC;`,
    [matchPattern]
  );
}

/**
 * CREATE ACTION: Inserts an active task item into a target day card.
 */
export async function createTask(
  text: string,
  dateKey: string,
  priority: TaskPriority = 'none',
  scheduledTime: string | null = null,
): Promise<number> {
  if (!TASK_PRIORITIES.includes(priority)) throw new Error('Invalid task priority.');
  if (scheduledTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduledTime)) {
    throw new Error('Task time must use HH:MM format.');
  }

  const db = await initializeDatabase();
  const result = await db.runAsync(
    'INSERT INTO todos (text, date_key, is_completed, priority, scheduled_time) VALUES (?, ?, 0, ?, ?);',
    [text, dateKey, priority, scheduledTime]
  );
  return result.lastInsertRowId;
}

/**
 * Updates the priority assigned to an existing task.
 */
export async function updateTaskPriority(id: number, priority: TaskPriority): Promise<void> {
  if (!TASK_PRIORITIES.includes(priority)) throw new Error('Invalid task priority.');

  const db = await initializeDatabase();
  await db.runAsync('UPDATE todos SET priority = ? WHERE id = ?;', [priority, id]);
}

/** Updates the visible title of an existing task. */
export async function updateTaskText(id: number, text: string): Promise<void> {
  const trimmedText = text.trim();
  if (!trimmedText) throw new Error('Task text cannot be empty.');

  const db = await initializeDatabase();
  await db.runAsync('UPDATE todos SET text = ? WHERE id = ?;', [trimmedText, id]);
}

/** Updates all manually editable task fields in one local database write. */
export async function updateTaskDetails(
  id: number,
  text: string,
  dateKey: string,
  priority: TaskPriority,
  scheduledTime: string | null,
): Promise<void> {
  const trimmedText = text.trim();
  if (!trimmedText) throw new Error('Task text cannot be empty.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('Task date must use YYYY-MM-DD format.');
  if (!TASK_PRIORITIES.includes(priority)) throw new Error('Invalid task priority.');
  if (scheduledTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduledTime)) {
    throw new Error('Task time must use HH:MM format.');
  }

  const db = await initializeDatabase();
  await db.runAsync(
    'UPDATE todos SET text = ?, date_key = ?, priority = ?, scheduled_time = ? WHERE id = ?;',
    [trimmedText, dateKey, priority, scheduledTime, id],
  );
}

/** Updates or clears a task's optional scheduled time. */
export async function updateTaskTime(id: number, scheduledTime: string | null): Promise<void> {
  if (scheduledTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduledTime)) {
    throw new Error('Task time must use HH:MM format.');
  }

  const db = await initializeDatabase();
  await db.runAsync('UPDATE todos SET scheduled_time = ? WHERE id = ?;', [scheduledTime, id]);
}

/**
 * TOGGLE STATUS ACTION: Modifies whether an entity is checked off or pending.
 */
export async function updateTaskStatus(id: number, isCompleted: boolean): Promise<void> {
  const db = await initializeDatabase();
  const statusValue = isCompleted ? 1 : 0;
  await db.runAsync(
    'UPDATE todos SET is_completed = ? WHERE id = ?;',
    [statusValue, id]
  );
}

/**
 * RESCHEDULE ACTION: Moves an existing item row to another date.
 */
export async function rescheduleTask(id: number, targetDateKey: string): Promise<void> {
  const db = await initializeDatabase();
  await db.runAsync(
    'UPDATE todos SET date_key = ? WHERE id = ?;',
    [targetDateKey, id]
  );
}

/**
 * DELETE ACTION: Erases a task completely from storage records.
 */
export async function deleteTask(id: number): Promise<void> {
  const db = await initializeDatabase();
  await db.runAsync('DELETE FROM todos WHERE id = ?;', [id]);
}

import OpenAI from 'openai';
import * as DB from './db';

const AGENT_TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'getTasksForDate',
      description: 'Read every task for one exact date. Use this to inspect a day other than the one currently visible.',
      parameters: {
        type: 'object',
        properties: {
          dateKey: { type: 'string', description: 'Date to inspect in YYYY-MM-DD format.' },
        },
        required: ['dateKey'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'createTask',
      description: 'Create one new task for a specific date. Use one call per task.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'A concise, actionable task title.' },
          dateKey: { type: 'string', description: 'Target date in YYYY-MM-DD format.' },
          priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'], description: 'Use none unless the user states or clearly indicates a priority.' },
          scheduledTime: { type: 'string', description: 'Optional exact local time in 24-hour HH:MM format. Omit it if the user did not state a time.' },
        },
        required: ['text', 'dateKey', 'priority'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getTaskById',
      description: 'Read one task by an exact ID when the user references a task ID or when confirming its latest state.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'The exact task ID.' },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'updateTaskTime',
      description: 'Set or clear one existing task time. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
          scheduledTime: { type: 'string', description: 'New local time in 24-hour HH:MM format. Use an empty string to clear it.' },
        },
        required: ['id', 'scheduledTime'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'updateTaskText',
      description: 'Rename or clarify one existing task. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
          text: { type: 'string', description: 'The new concise task title.' },
        },
        required: ['id', 'text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getTasksForDateRange',
      description: 'Read every task in an inclusive date range before resolving a request that depends on schedule context.',
      parameters: {
        type: 'object',
        properties: {
          startDateKey: { type: 'string', description: 'Inclusive range start in YYYY-MM-DD format.' },
          endDateKey: { type: 'string', description: 'Inclusive range end in YYYY-MM-DD format.' },
        },
        required: ['startDateKey', 'endDateKey'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'searchTasksByKeyword',
      description: 'Find existing tasks by a distinctive word or phrase. Use this before changing a task referenced by description rather than ID.',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: 'Distinctive word or short phrase from the task.' },
        },
        required: ['keyword'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'updateTaskStatus',
      description: 'Mark one existing task complete or incomplete. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
          isCompleted: { type: 'boolean', description: 'True for completed; false for pending.' },
        },
        required: ['id', 'isCompleted'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'updateTaskPriority',
      description: 'Set one existing task priority. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
          priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'], description: 'New task priority.' },
        },
        required: ['id', 'priority'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'rescheduleTask',
      description: 'Move one existing task to another date. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
          targetDateKey: { type: 'string', description: 'New date in YYYY-MM-DD format.' },
        },
        required: ['id', 'targetDateKey'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'deleteTask',
      description: 'Permanently delete one existing task. Use an ID returned by a read tool.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'number', description: 'Task ID returned by a read tool.' },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
];

const MAX_AGENT_STEPS = 8;
export const MAX_CONVERSATION_MESSAGES = 12;

export type AgentActivity = {
  id: string;
  label: string;
  status: 'running' | 'completed' | 'failed';
};

export type AgentActivityListener = (activity: AgentActivity) => void;

export type TaskProposal = {
  id: string;
  action: 'createTask' | 'updateTaskStatus' | 'updateTaskPriority' | 'updateTaskText' | 'updateTaskTime' | 'rescheduleTask' | 'deleteTask';
  text?: string;
  dateKey?: string;
  priority?: DB.TaskPriority;
  scheduledTime?: string | null;
  taskId?: number;
  taskLabel?: string;
  isCompleted?: boolean;
};

export type AgentResult = {
  message: string;
  proposals: TaskProposal[];
};

export type ConversationMessage = {
  role: 'user' | 'assistant';
  content: string;
};

/** Keeps a bounded, ordered conversation window so each request has useful recent context. */
export function compactConversationContext(
  messages: ConversationMessage[],
  maxMessages: number = MAX_CONVERSATION_MESSAGES,
): ConversationMessage[] {
  return messages.slice(-maxMessages);
}

function describeCurrentTasks(tasks: DB.LocalTodo[]): string {
  if (tasks.length === 0) return 'No tasks on this date.';

  return tasks
    .map((task) => {
      const state = task.is_completed === 1 ? 'complete' : 'pending';
      const time = task.scheduled_time ? ` at ${task.scheduled_time}` : '';
      return `#${task.id} ${task.text} (${state}, ${task.priority} priority${time})`;
    })
    .join('\n');
}

function todayInLocalTime(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function runTool(name: string, args: unknown): Promise<unknown> {
  const parameters = args as Record<string, unknown>;

  switch (name) {
    case 'createTask':
      return {
        proposal: await makeProposal(name, parameters),
      };
    case 'getTasksForDate':
      return await DB.getTasksForDate(String(parameters.dateKey));
    case 'getTasksForDateRange':
      return await DB.getTasksForDateRange(String(parameters.startDateKey), String(parameters.endDateKey));
    case 'searchTasksByKeyword':
      return await DB.searchTasksByKeyword(String(parameters.keyword));
    case 'getTaskById':
      return await DB.getTaskById(Number(parameters.id));
    case 'updateTaskStatus':
      return { proposal: await makeProposal(name, parameters) };
    case 'updateTaskPriority':
      return { proposal: await makeProposal(name, parameters) };
    case 'updateTaskText':
      return { proposal: await makeProposal(name, parameters) };
    case 'updateTaskTime':
      return { proposal: await makeProposal(name, parameters) };
    case 'rescheduleTask':
      return { proposal: await makeProposal(name, parameters) };
    case 'deleteTask':
      return { proposal: await makeProposal(name, parameters) };
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

async function makeProposal(name: string, parameters: Record<string, unknown>): Promise<Omit<TaskProposal, 'id'>> {
  const taskId = Number(parameters.id);
  const taskLabel = Number.isFinite(taskId) ? (await DB.getTaskById(taskId))?.text ?? `Task #${taskId}` : undefined;
  switch (name) {
    case 'createTask':
      return {
        action: 'createTask',
        text: String(parameters.text),
        dateKey: String(parameters.dateKey),
        priority: parameters.priority as DB.TaskPriority,
        scheduledTime: typeof parameters.scheduledTime === 'string' ? parameters.scheduledTime : null,
      };
    case 'updateTaskStatus':
      return { action: 'updateTaskStatus', taskId, taskLabel, isCompleted: parameters.isCompleted === true };
    case 'updateTaskPriority':
      return { action: 'updateTaskPriority', taskId, taskLabel, priority: parameters.priority as DB.TaskPriority };
    case 'updateTaskText':
      return { action: 'updateTaskText', taskId, taskLabel, text: String(parameters.text) };
    case 'updateTaskTime':
      return { action: 'updateTaskTime', taskId, taskLabel, scheduledTime: String(parameters.scheduledTime) || null };
    case 'rescheduleTask':
      return { action: 'rescheduleTask', taskId, taskLabel, dateKey: String(parameters.targetDateKey) };
    case 'deleteTask':
      return { action: 'deleteTask', taskId, taskLabel };
    default:
      throw new Error(`Cannot create a proposal for ${name}.`);
  }
}

/** Applies an explicit user-approved task proposal to the local database. */
export async function applyTaskProposal(proposal: TaskProposal): Promise<void> {
  switch (proposal.action) {
    case 'createTask':
      await DB.createTask(proposal.text ?? '', proposal.dateKey ?? '', proposal.priority ?? 'none', proposal.scheduledTime ?? null);
      return;
    case 'updateTaskStatus':
      await DB.updateTaskStatus(proposal.taskId!, proposal.isCompleted === true);
      return;
    case 'updateTaskPriority':
      await DB.updateTaskPriority(proposal.taskId!, proposal.priority ?? 'none');
      return;
    case 'updateTaskText':
      await DB.updateTaskText(proposal.taskId!, proposal.text ?? '');
      return;
    case 'updateTaskTime':
      await DB.updateTaskTime(proposal.taskId!, proposal.scheduledTime ?? null);
      return;
    case 'rescheduleTask':
      await DB.rescheduleTask(proposal.taskId!, proposal.dateKey ?? '');
      return;
    case 'deleteTask':
      await DB.deleteTask(proposal.taskId!);
  }
}

function getToolLabel(name: string, args: unknown): string {
  const parameters = args as Record<string, unknown>;

  switch (name) {
    case 'createTask':
      return 'Create task';
    case 'getTasksForDate':
      return 'Read day';
    case 'getTasksForDateRange':
      return 'Read schedule';
    case 'searchTasksByKeyword':
      return 'Search tasks';
    case 'getTaskById':
      return 'Read task';
    case 'updateTaskStatus':
      return parameters.isCompleted === true ? 'Mark task complete' : 'Reopen task';
    case 'updateTaskPriority':
      return 'Set task priority';
    case 'updateTaskText':
      return 'Update task title';
    case 'updateTaskTime':
      return 'Set task time';
    case 'rescheduleTask':
      return 'Reschedule task';
    case 'deleteTask':
      return 'Delete task';
    default:
      return 'Run task action';
  }
}

function didToolFail(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;

  const value = result as Record<string, unknown>;
  return Boolean(value.error);
}

/**
 * Runs a bounded agent loop. Tool results are returned to the model so it can chain reads
 * and mutations before giving the user a final summary.
 */
export async function processBrainDump(
  userInput: string,
  activeCardDateKey: string,
  activeTasks: DB.LocalTodo[],
  conversation: ConversationMessage[],
  apiKey: string,
  userName: string,
  onActivity?: AgentActivityListener,
): Promise<AgentResult> {
  const openai = new OpenAI({ apiKey });
  const today = todayInLocalTime();
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content: `You are Outdo, an action-oriented task-management agent helping ${userName}.

Context:
- Today is ${today}.
- The user is currently viewing ${activeCardDateKey}.
- Tasks currently visible on that date:
${describeCurrentTasks(activeTasks)}

Operating rules:
1. Complete the user's request using tools whenever it changes or needs information from their tasks. You may call tools repeatedly; after every tool result, decide what next action is needed.
2. You receive the currently visible date and its task snapshot. For any other date, use getTasksForDate or getTasksForDateRange first. For a task described by words, use searchTasksByKeyword. For an exact ID, use getTaskById. Before every mutation of an existing task, read first and use a returned ID—never invent an ID.
3. Any tool that changes a task creates a draft proposal only; it does not modify the database. Say that the user can review the proposed changes. If a search has no clear match, explain the ambiguity instead of proposing a change.
4. A task with no stated date belongs on the currently viewed date. Interpret today/tomorrow and relative dates from Today, not the viewed date. Keep all dates as YYYY-MM-DD.
5. Every new task must use one priority: none, low, medium, or high. Use none when the user gives no priority. Only infer a higher priority from unambiguous language such as "urgent", "ASAP", or "critical". When an exact time is stated, set scheduledTime as 24-hour HH:MM; otherwise omit it. Break multi-task requests into individual createTask calls. A request can require several reads and mutations.
6. Do not claim an action succeeded when it has only been proposed. After all planning is complete, respond with a brief, plain-language summary only.`,
    },
    ...compactConversationContext(conversation).map((message) => ({
      role: message.role,
      content: message.content,
    }) as OpenAI.Chat.ChatCompletionMessageParam),
    { role: 'user', content: userInput },
  ];

  const proposals: TaskProposal[] = [];

  for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages,
      tools: AGENT_TOOLS,
      // The task snapshot covers the currently visible day. The agent chooses a tool when
      // it needs extra information or must make a change, avoiding needless database calls.
      tool_choice: 'auto',
    });
    const message = completion.choices[0]?.message;

    if (!message) throw new Error('The AI returned no response.');

    const toolCalls = message.tool_calls?.filter((toolCall) => toolCall.type === 'function') ?? [];
    if (toolCalls.length === 0) {
      return { message: message.content?.trim() || 'Your tasks are up to date.', proposals };
    }

    messages.push(message);

    for (const toolCall of toolCalls) {
      let result: unknown;
      const activityId = `${step}-${toolCall.id}`;
      let activityLabel = 'Run task action';

      try {
        const args = JSON.parse(toolCall.function.arguments) as unknown;
        activityLabel = getToolLabel(toolCall.function.name, args);
        onActivity?.({ id: activityId, label: activityLabel, status: 'running' });
        result = await runTool(toolCall.function.name, args);
        const proposedAction = (result as { proposal?: Omit<TaskProposal, 'id'> }).proposal;
        if (proposedAction) {
          proposals.push({ id: toolCall.id, ...proposedAction });
        }
      } catch (error) {
        console.error(`Tool execution failed for ${toolCall.function.name}:`, error);
        result = { error: error instanceof Error ? error.message : 'Tool execution failed.' };
      }

      onActivity?.({
        id: activityId,
        label: activityLabel,
        status: didToolFail(result) ? 'failed' : 'completed',
      });

      messages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: JSON.stringify(result),
      });
    }
  }

  return { message: 'I prepared the available task changes, but stopped before planning further actions.', proposals };
}

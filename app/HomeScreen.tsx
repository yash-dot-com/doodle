import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  createTask,
  deleteTask,
  getTodosForDate,
  initializeDatabase,
  LocalTodo,
  updateTaskDetails,
  updateTaskStatus,
} from '../services/db';
import {
  AgentActivity,
  applyTaskProposal,
  compactConversationContext,
  ConversationMessage,
  processBrainDump,
  TaskProposal,
} from '../services/ai';
import {
  deleteOpenAiApiKey,
  getOpenAiApiKey,
  getUserProfile,
  saveOpenAiApiKey,
  saveUserName,
  UserProfile,
} from '../services/profile';
import { getPlanningReminder, PlanningReminder, savePlanningReminder } from '../services/reminders';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const VIRTUAL_TOTAL_DAYS = 10_000;
const INITIAL_CENTER_INDEX = Math.floor(VIRTUAL_TOTAL_DAYS / 2);

// ---- Style tokens (matches the reference dashboard style) ----
const COLORS = {
  bg: '#050505',
  card: '#111113',
  cardBorder: 'rgba(255,255,255,0.07)',
  pill: '#1C1C1F',
  pillBorder: 'rgba(255,255,255,0.09)',
  accent: '#4C5FEF',
  accentPressed: '#3E4FD1',
  textPrimary: '#FFFFFF',
  textSecondary: '#8E8E93',
  textMuted: '#5A5A60',
  danger: '#FCA5A5',
  success: '#A7F3D0',
};

type DateStrings = {
  dateKey: string;
  heading: string;
};

const PRIORITY_GROUPS: { key: LocalTodo['priority']; label: string }[] = [
  { key: 'high', label: 'HIGH PRIORITY' },
  { key: 'medium', label: 'MEDIUM PRIORITY' },
  { key: 'low', label: 'LOW PRIORITY' },
  { key: 'none', label: 'OTHER TASKS' },
];

function formatTaskTime(time: string | null): string | null {
  if (!time) return null;
  const [hour, minute] = time.split(':').map(Number);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function describeProposalOutcome(proposal: TaskProposal, outcome: 'approved' | 'declined'): string {
  const target = proposal.taskLabel ?? proposal.text ?? 'the proposed task change';
  return `Feedback: The user ${outcome} the ${proposal.action} proposal for "${target}".`;
}

function formatDate(date: Date): DateStrings {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return {
    dateKey: `${year}-${month}-${day}`,
    heading: date
      .toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      })
      .toUpperCase(),
  };
}

// ---- Reusable press-scale wrapper for subtle microinteractions ----
function PressScale({
  onPress,
  style,
  children,
  disabled,
  accessibilityRole,
  accessibilityLabel,
  accessibilityState,
}: {
  onPress?: () => void;
  style?: any;
  children: React.ReactNode;
  disabled?: boolean;
  accessibilityRole?: any;
  accessibilityLabel?: string;
  accessibilityState?: any;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(scale, {
      toValue: 0.96,
      useNativeDriver: true,
      speed: 50,
      bounciness: 6,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 50,
      bounciness: 6,
    }).start();
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      disabled={disabled}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </TouchableOpacity>
  );
}

function ProposalCard({
  proposal,
  onChange,
  onApprove,
  onSkip,
}: {
  proposal: TaskProposal;
  onChange: (changes: Partial<TaskProposal>) => void;
  onApprove: () => void;
  onSkip: () => void;
}) {
  const actionLabel: Record<TaskProposal['action'], string> = {
    createTask: 'NEW TASK',
    updateTaskStatus: proposal.isCompleted ? 'MARK COMPLETE' : 'REOPEN TASK',
    updateTaskPriority: 'CHANGE PRIORITY',
    updateTaskText: 'EDIT TASK',
    updateTaskTime: 'SET TIME',
    rescheduleTask: 'MOVE TASK',
    deleteTask: 'DELETE TASK',
  };
  const nextPriority = (priority: LocalTodo['priority']) => {
    const index = ['none', 'low', 'medium', 'high'].indexOf(priority);
    return ['none', 'low', 'medium', 'high'][(index + 1) % 4] as LocalTodo['priority'];
  };

  return (
    <View style={styles.proposalCard}>
      <Text style={styles.proposalHeading}>{actionLabel[proposal.action]}</Text>
      {proposal.taskLabel && <Text style={styles.proposalTaskLabel}>{proposal.taskLabel}</Text>}
      {proposal.text !== undefined && (
        <TextInput
          onChangeText={(text) => onChange({ text })}
          placeholder="Task title"
          placeholderTextColor={COLORS.textMuted}
          style={styles.proposalInput}
          value={proposal.text}
        />
      )}
      {proposal.dateKey !== undefined && (
        <TextInput
          autoCapitalize="none"
          onChangeText={(dateKey) => onChange({ dateKey })}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={COLORS.textMuted}
          style={styles.proposalInput}
          value={proposal.dateKey}
        />
      )}
      {proposal.scheduledTime !== undefined && (
        <TextInput
          autoCapitalize="none"
          onChangeText={(scheduledTime) => onChange({ scheduledTime: scheduledTime || null })}
          placeholder="Time (HH:MM, optional)"
          placeholderTextColor={COLORS.textMuted}
          style={styles.proposalInput}
          value={proposal.scheduledTime ?? ''}
        />
      )}
      {proposal.priority !== undefined && (
        <PressScale onPress={() => onChange({ priority: nextPriority(proposal.priority!) })} style={styles.proposalOption}>
          <Text style={styles.proposalOptionText}>PRIORITY · {proposal.priority.toUpperCase()}</Text>
        </PressScale>
      )}
      {proposal.isCompleted !== undefined && (
        <PressScale onPress={() => onChange({ isCompleted: !proposal.isCompleted })} style={styles.proposalOption}>
          <Text style={styles.proposalOptionText}>{proposal.isCompleted ? 'WILL MARK COMPLETE' : 'WILL REOPEN'}</Text>
        </PressScale>
      )}
      {proposal.action === 'deleteTask' && <Text style={styles.deleteProposalText}>This will permanently delete the task.</Text>}
      <View style={styles.proposalActions}>
        <PressScale onPress={onSkip} style={styles.skipProposalButton}><Text style={styles.skipProposalText}>SKIP</Text></PressScale>
        <PressScale onPress={onApprove} style={styles.approveProposalButton}><Text style={styles.approveProposalText}>APPROVE</Text></PressScale>
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const [inputText, setInputText] = useState('');
  const [isInputExpanded, setIsInputExpanded] = useState(false);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [isDatabaseReady, setIsDatabaseReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileNameInput, setProfileNameInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isSettingsVisible, setIsSettingsVisible] = useState(false);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'doddle'>('dashboard');
  const [isManualTaskVisible, setIsManualTaskVisible] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const [manualText, setManualText] = useState('');
  const [manualDate, setManualDate] = useState('');
  const [manualTime, setManualTime] = useState('');
  const [manualPriority, setManualPriority] = useState<LocalTodo['priority']>('none');
  const [planningReminder, setPlanningReminder] = useState<PlanningReminder>({ enabled: false, time: '09:00' });
  const [currentIndex, setCurrentIndex] = useState(INITIAL_CENTER_INDEX);
  const [todos, setTodos] = useState<LocalTodo[]>([]);
  const [conversation, setConversation] = useState<ConversationMessage[]>([]);
  const [proposals, setProposals] = useState<TaskProposal[]>([]);
  const [expandedPriorities, setExpandedPriorities] = useState<Record<LocalTodo['priority'], boolean>>({
    high: true,
    medium: true,
    low: true,
    none: true,
  });
  const [agentActivities, setAgentActivities] = useState<AgentActivity[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const inputRef = useRef<TextInput>(null);
  const baseDateRef = useRef(new Date());
  const latestRequestRef = useRef(0);
  const animatedWidth = useRef(new Animated.Value(112)).current;
  const animatedRadius = useRef(new Animated.Value(24)).current;
  const autoClearTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getDateForIndex = useCallback((index: number) => {
    const date = new Date(baseDateRef.current);
    date.setDate(date.getDate() + index - INITIAL_CENTER_INDEX);
    return date;
  }, []);

  const refreshTodos = useCallback(
    async (index: number) => {
      const requestId = ++latestRequestRef.current;

      try {
        const { dateKey } = formatDate(getDateForIndex(index));
        const rows = await getTodosForDate(dateKey);

        if (requestId === latestRequestRef.current) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setTodos(rows);
          setErrorMessage(null);
        }
      } catch (error) {
        console.error('Unable to load tasks for the selected date:', error);
        if (requestId === latestRequestRef.current) {
          setErrorMessage('Your tasks could not be loaded. Please try again.');
        }
      }
    },
    [getDateForIndex],
  );

  useEffect(() => {
    let isMounted = true;

    async function prepareDatabase() {
      try {
        await initializeDatabase();
        if (!isMounted) return;

        setIsDatabaseReady(true);
        await refreshTodos(INITIAL_CENTER_INDEX);
      } catch (error) {
        console.error('Unable to initialize the local database:', error);
        if (isMounted) {
          setErrorMessage('Your local task storage could not be opened.');
        }
      }
    }

    void prepareDatabase();
    return () => {
      isMounted = false;
    };
  }, [refreshTodos]);

  useEffect(() => {
    void getUserProfile()
      .then((storedProfile) => {
        setProfile(storedProfile);
        setProfileNameInput(storedProfile.name ?? '');
      })
      .catch((error) => {
        console.error('Unable to load your profile:', error);
        setErrorMessage('Your local profile could not be opened.');
      });
  }, []);

  useEffect(() => { void getPlanningReminder().then(setPlanningReminder).catch(() => undefined); }, []);

  useEffect(() => {
    if (autoClearTimeoutRef.current) {
      clearTimeout(autoClearTimeoutRef.current);
      autoClearTimeoutRef.current = null;
    }

    const hasContentToClear = Boolean(aiMessage) || agentActivities.length > 0;
    if (!hasContentToClear || isAiLoading) return;

    autoClearTimeoutRef.current = setTimeout(() => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setAiMessage(null);
      setAgentActivities([]);
    }, 6000);

    return () => {
      if (autoClearTimeoutRef.current) {
        clearTimeout(autoClearTimeoutRef.current);
        autoClearTimeoutRef.current = null;
      }
    };
  }, [aiMessage, agentActivities, isAiLoading]);

  const animateInput = (expanded: boolean, onComplete?: () => void) => {
    Animated.parallel([
      Animated.timing(animatedWidth, {
        toValue: expanded ? SCREEN_WIDTH - 32 : 112,
        duration: expanded ? 250 : 220,
        useNativeDriver: false,
      }),
      Animated.timing(animatedRadius, {
        toValue: expanded ? 16 : 24,
        duration: expanded ? 250 : 220,
        useNativeDriver: false,
      }),
    ]).start(({ finished }) => {
      if (finished) onComplete?.();
    });
  };

  const expandInput = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIsInputExpanded(true);
    setAiMessage(null);
    animateInput(true, () => inputRef.current?.focus());
  };

  const collapseInput = () => {
    Keyboard.dismiss();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIsInputExpanded(false);
    animateInput(false);
  };

  const handleToggleTodo = async (todo: LocalTodo) => {
    if (!isDatabaseReady) return;

    try {
      await updateTaskStatus(todo.id, todo.is_completed !== 1);
      await refreshTodos(currentIndex);
    } catch (error) {
      console.error('Unable to update task status:', error);
      setErrorMessage('That task could not be updated. Please try again.');
    }
  };

  const confirmDeleteTask = (todo: LocalTodo) => {
    Alert.alert('Delete task?', `Delete "${todo.text}" permanently?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteTask(todo.id);
              await refreshTodos(currentIndex);
            } catch (error) {
              console.error('Unable to delete task:', error);
              setErrorMessage('That task could not be deleted.');
            }
          })();
        },
      },
    ]);
  };

  const handleBrainDumpSubmit = async () => {
    const trimmedInput = inputText.trim();
    if (!trimmedInput || isAiLoading || !isDatabaseReady) return;

    const apiKey = await getOpenAiApiKey();
    if (!apiKey || !profile?.name) {
      setErrorMessage('Add your name and API key to use AI planning.');
      return;
    }

    const { dateKey } = formatDate(getDateForIndex(currentIndex));
    setIsAiLoading(true);
    setErrorMessage(null);
    setAiMessage(null);
    setAgentActivities([]);

    try {
      const result = await processBrainDump(
        trimmedInput,
        dateKey,
        todos,
        conversation,
        apiKey,
        profile.name,
        (activity) => {
        setAgentActivities((currentActivities) => {
          const existingIndex = currentActivities.findIndex((item) => item.id === activity.id);
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          if (existingIndex === -1) return [...currentActivities, activity];

          const nextActivities = [...currentActivities];
          nextActivities[existingIndex] = activity;
          return nextActivities;
        });
        },
      );
      setConversation((currentConversation) => compactConversationContext([
        ...currentConversation,
        { role: 'user', content: trimmedInput },
        { role: 'assistant', content: result.message },
      ]));
      setInputText('');
      setProposals(result.proposals);
      setAiMessage(result.message);
      await refreshTodos(currentIndex);
      collapseInput();
    } catch (error) {
      console.error('Unable to process brain dump:', error);
      setErrorMessage('Your thought could not be processed. Please try again.');
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleProposalChange = (id: string, changes: Partial<TaskProposal>) => {
    setProposals((current) => current.map((proposal) => (proposal.id === id ? { ...proposal, ...changes } : proposal)));
  };

  const handleApproveProposal = async (proposal: TaskProposal) => {
    try {
      await applyTaskProposal(proposal);
      setProposals((current) => current.filter((item) => item.id !== proposal.id));
      setConversation((current) => compactConversationContext([
        ...current,
        { role: 'assistant', content: describeProposalOutcome(proposal, 'approved') },
      ]));
      await refreshTodos(currentIndex);
      setAiMessage('Task change applied.');
    } catch (error) {
      console.error('Unable to apply the task proposal:', error);
      setErrorMessage('That proposed change could not be applied. Please check its details.');
    }
  };

  const handleSkipProposal = (proposal: TaskProposal) => {
    setProposals((current) => current.filter((item) => item.id !== proposal.id));
    setConversation((current) => compactConversationContext([
      ...current,
      { role: 'assistant', content: describeProposalOutcome(proposal, 'declined') },
    ]));
  };

  const handleSaveProfile = async () => {
    const name = profileNameInput.trim();
    const apiKey = apiKeyInput.trim();
    if (!name || (!profile?.hasApiKey && !apiKey)) {
      setErrorMessage('Enter your name and OpenAI API key to continue.');
      return;
    }

    setIsSavingProfile(true);
    try {
      await saveUserName(name);
      if (apiKey) await saveOpenAiApiKey(apiKey);
      setProfile({ name, hasApiKey: Boolean(apiKey) || profile?.hasApiKey === true });
      setApiKeyInput('');
      setIsSettingsVisible(false);
      setErrorMessage(null);
    } catch (error) {
      console.error('Unable to save your profile:', error);
      setErrorMessage('Your profile could not be saved locally.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleDeleteApiKey = async () => {
    try {
      await deleteOpenAiApiKey();
      setProfile((current) => (current ? { ...current, hasApiKey: false } : current));
      setApiKeyInput('');
      setErrorMessage(null);
    } catch (error) {
      console.error('Unable to delete the API key:', error);
      setErrorMessage('Your API key could not be deleted.');
    }
  };

  const openSettings = () => {
    setProfileNameInput(profile?.name ?? '');
    setApiKeyInput('');
    setIsSettingsVisible(true);
  };

  const adjustPlanningTime = (minutes: number) => {
    const [hour, minute] = planningReminder.time.split(':').map(Number);
    const total = (hour * 60 + minute + minutes + 1440) % 1440;
    setPlanningReminder((current) => ({ ...current, time: `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` }));
  };

  const saveReminder = async () => {
    try {
      const scheduled = await savePlanningReminder(planningReminder.enabled, planningReminder.time, profile?.name ?? 'there');
      if (!scheduled) {
        setPlanningReminder((current) => ({ ...current, enabled: false }));
        setErrorMessage('Notifications are off. Enable them in device settings to receive reminders.');
      }
    } catch (error) {
      console.error('Unable to save reminder:', error);
      setErrorMessage('Your daily reminder could not be saved.');
    }
  };

  const confirmDeleteApiKey = () => {
    Alert.alert('Delete saved API key?', 'AI planning will be unavailable until you add another key.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete key', style: 'destructive', onPress: () => void handleDeleteApiKey() },
    ]);
  };

  const openManualTask = (task?: LocalTodo) => {
    const selectedDate = formatDate(getDateForIndex(currentIndex)).dateKey;
    setEditingTaskId(task?.id ?? null);
    setManualText(task?.text ?? '');
    setManualDate(task?.date_key ?? selectedDate);
    setManualTime(task?.scheduled_time ?? '');
    setManualPriority(task?.priority ?? 'none');
    setIsManualTaskVisible(true);
  };

  const saveManualTask = async () => {
    try {
      if (editingTaskId === null) {
        await createTask(manualText, manualDate, manualPriority, manualTime.trim() || null);
      } else {
        await updateTaskDetails(editingTaskId, manualText, manualDate, manualPriority, manualTime.trim() || null);
      }
      setIsManualTaskVisible(false);
      await refreshTodos(currentIndex);
    } catch (error) {
      console.error('Unable to save manual task:', error);
      setErrorMessage('Check the task title, date, and optional time.');
    }
  };

  const handleMomentumScrollEnd = (event: { nativeEvent: { contentOffset: { x: number } } }) => {
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / SCREEN_WIDTH);
    if (nextIndex === currentIndex || nextIndex < 0 || nextIndex >= VIRTUAL_TOTAL_DAYS) return;

    setCurrentIndex(nextIndex);
    void refreshTodos(nextIndex);
  };

  const renderDay = ({ index }: { index: number }) => {
    const { heading } = formatDate(getDateForIndex(index));
    const isActive = index === currentIndex;
    const dayTodos = isActive ? todos : [];
    const pendingCount = dayTodos.filter((todo) => todo.is_completed === 0).length;
    const completedCount = dayTodos.length - pendingCount;
    const progress = dayTodos.length === 0 ? 0 : completedCount / dayTodos.length;

    return (
      <View style={styles.cardWrapper}>
        <Text style={styles.dateHeading}>{heading}</Text>
        <View style={styles.dayCard}>
          <View style={styles.cardHeader}>
            <Text style={styles.statusLabel}>TASKS</Text>
            <View style={styles.countBadge}>
              <Text style={styles.countText}>{pendingCount} pending</Text>
            </View>
          </View>
          <View style={styles.progressSection}>
            <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${progress * 100}%` }]} /></View>
            <Text style={styles.progressText}>{completedCount}/{dayTodos.length} complete</Text>
          </View>

          {!isDatabaseReady ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator color={COLORS.textPrimary} />
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              {dayTodos.length === 0 ? (
                <Text style={styles.emptyText}>Nothing here yet. Ask Doddle to help plan this day.</Text>
              ) : (
                PRIORITY_GROUPS.map((group) => {
                  const groupTodos = dayTodos.filter((todo) => todo.priority === group.key);
                  if (groupTodos.length === 0) return null;
                  const isExpanded = expandedPriorities[group.key];
                  return (
                    <View key={group.key} style={styles.priorityGroup}>
                      <PressScale
                        accessibilityRole="button"
                        accessibilityLabel={`${group.label}, ${groupTodos.length} tasks`}
                        onPress={() => setExpandedPriorities((current) => ({ ...current, [group.key]: !current[group.key] }))}
                        style={styles.priorityGroupHeader}
                      >
                        <Text style={styles.priorityGroupLabel}>{group.label}</Text>
                        <Text style={styles.priorityGroupCount}>{groupTodos.length} · {isExpanded ? '−' : '+'}</Text>
                      </PressScale>
                      {isExpanded && groupTodos.map((item) => (
                        <TouchableOpacity key={item.id} activeOpacity={1} delayLongPress={500} onLongPress={() => confirmDeleteTask(item)} style={styles.todoRow}>
                          <PressScale accessibilityRole="checkbox" accessibilityState={{ checked: item.is_completed === 1 }} onPress={() => void handleToggleTodo(item)} style={[styles.checkbox, item.is_completed === 1 && styles.checkboxChecked]}>
                            {item.is_completed === 1 && <Text style={styles.checkMark}>✓</Text>}
                          </PressScale>
                          <View style={styles.todoContent}>
                            <Text style={[styles.todoText, item.is_completed === 1 && styles.todoTextCompleted]}>{item.text}</Text>
                            {formatTaskTime(item.scheduled_time) && <Text style={styles.taskTime}>{formatTaskTime(item.scheduled_time)}</Text>}
                          </View>
                          <PressScale accessibilityLabel={`Edit ${item.text}`} onPress={() => openManualTask(item)} style={styles.editTaskButton}><Text style={styles.editTaskText}>EDIT</Text></PressScale>
                        </TouchableOpacity>
                      ))}
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}
        </View>
        {isActive && <PressScale onPress={() => openManualTask()} style={styles.addTaskButton}><Text style={styles.addTaskText}>+ ADD TASK</Text></PressScale>}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <StatusBar style="light" />

      <Modal animationType="slide" transparent visible={profile !== null && (!profile.name || !profile.hasApiKey || isSettingsVisible)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.profileSheet}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.profileEyebrow}>{isSettingsVisible ? 'SETTINGS' : 'WELCOME TO OUTDO'}</Text>
              <Text style={styles.profileTitle}>{isSettingsVisible ? 'Your local profile' : 'Plan with less friction.'}</Text>
              <Text style={styles.profileDescription}>
                Your name and API key stay on this device. Outdo does not collect or sync your tasks. Thoughts you send for AI planning are sent to OpenAI.
              </Text>
              <Text style={styles.fieldLabel}>NAME</Text>
              <TextInput
                autoCapitalize="words"
                editable={!isSavingProfile}
                onChangeText={setProfileNameInput}
                placeholder="What should we call you?"
                placeholderTextColor={COLORS.textMuted}
                style={styles.profileInput}
                value={profileNameInput}
              />
              <Text style={styles.fieldLabel}>OPENAI API KEY</Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isSavingProfile}
                onChangeText={setApiKeyInput}
                placeholder={profile?.hasApiKey ? 'Saved securely — paste a new key to replace it' : 'Paste your API key'}
                placeholderTextColor={COLORS.textMuted}
                secureTextEntry
                style={styles.profileInput}
                value={apiKeyInput}
              />
              <PressScale disabled={isSavingProfile} onPress={() => void handleSaveProfile()} style={styles.profilePrimaryButton}>
                <Text style={styles.profilePrimaryText}>{isSavingProfile ? 'SAVING…' : isSettingsVisible ? 'SAVE CHANGES' : 'CONTINUE'}</Text>
              </PressScale>
              {isSettingsVisible && profile?.hasApiKey && (
                <PressScale onPress={confirmDeleteApiKey} style={styles.profileSecondaryButton}>
                  <Text style={styles.profileSecondaryText}>DELETE SAVED API KEY</Text>
                </PressScale>
              )}
              {isSettingsVisible && (
                <View style={styles.reminderSection}>
                  <Text style={styles.fieldLabel}>DAILY PLANNING REMINDER</Text>
                  <PressScale onPress={() => setPlanningReminder((current) => ({ ...current, enabled: !current.enabled }))} style={styles.profileSecondaryButton}>
                    <Text style={styles.profileSecondaryText}>{planningReminder.enabled ? 'REMINDER ON' : 'REMINDER OFF'}</Text>
                  </PressScale>
                  <View style={styles.timeControl}>
                    <PressScale onPress={() => adjustPlanningTime(-60)} style={styles.timeButton}><Text style={styles.timeButtonText}>− HOUR</Text></PressScale>
                    <Text style={styles.reminderTime}>{formatTaskTime(planningReminder.time)}</Text>
                    <PressScale onPress={() => adjustPlanningTime(60)} style={styles.timeButton}><Text style={styles.timeButtonText}>+ HOUR</Text></PressScale>
                  </View>
                  <View style={styles.timeControl}>
                    <PressScale onPress={() => adjustPlanningTime(-15)} style={styles.timeButton}><Text style={styles.timeButtonText}>− 15 MIN</Text></PressScale>
                    <PressScale onPress={() => adjustPlanningTime(15)} style={styles.timeButton}><Text style={styles.timeButtonText}>+ 15 MIN</Text></PressScale>
                  </View>
                  <PressScale onPress={() => void saveReminder()} style={styles.profileSecondaryButton}><Text style={styles.profileSecondaryText}>SAVE REMINDER</Text></PressScale>
                </View>
              )}
              {isSettingsVisible && (
                <PressScale onPress={() => setIsSettingsVisible(false)} style={styles.profileSecondaryButton}>
                  <Text style={styles.profileSecondaryText}>CANCEL</Text>
                </PressScale>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal animationType="slide" transparent visible={isManualTaskVisible}>
        <View style={styles.modalBackdrop}>
          <View style={styles.profileSheet}>
            <Text style={styles.profileEyebrow}>{editingTaskId === null ? 'MANUAL TASK' : 'EDIT TASK'}</Text>
            <TextInput autoFocus onChangeText={setManualText} placeholder="What needs doing?" placeholderTextColor={COLORS.textMuted} style={styles.profileInput} value={manualText} />
            <Text style={styles.fieldLabel}>DATE</Text>
            <TextInput autoCapitalize="none" onChangeText={setManualDate} placeholder="YYYY-MM-DD" placeholderTextColor={COLORS.textMuted} style={styles.profileInput} value={manualDate} />
            <Text style={styles.fieldLabel}>TIME (OPTIONAL)</Text>
            <TextInput autoCapitalize="none" onChangeText={setManualTime} placeholder="HH:MM" placeholderTextColor={COLORS.textMuted} style={styles.profileInput} value={manualTime} />
            <PressScale onPress={() => setManualPriority((current) => ['none', 'low', 'medium', 'high'][(['none', 'low', 'medium', 'high'].indexOf(current) + 1) % 4] as LocalTodo['priority'])} style={styles.profileSecondaryButton}>
              <Text style={styles.profileSecondaryText}>PRIORITY · {manualPriority.toUpperCase()}</Text>
            </PressScale>
            <PressScale onPress={() => void saveManualTask()} style={styles.profilePrimaryButton}><Text style={styles.profilePrimaryText}>SAVE TASK</Text></PressScale>
            <PressScale onPress={() => setIsManualTaskVisible(false)} style={styles.profileSecondaryButton}><Text style={styles.profileSecondaryText}>CANCEL</Text></PressScale>
          </View>
        </View>
      </Modal>

      {isInputExpanded && (
        <TouchableOpacity
          activeOpacity={1}
          disabled={isAiLoading}
          onPress={collapseInput}
          style={styles.dismissOverlay}
        />
      )}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}
        style={styles.mainLayout}
      >
        <View style={styles.topBar}>
          <Text style={styles.greeting}>{profile?.name ? `HI, ${profile.name.toUpperCase()}` : 'OUTDO'}</Text>
          {profile?.name && <PressScale onPress={openSettings} style={styles.settingsButton}><Text style={styles.settingsButtonText}>⚙</Text></PressScale>}
        </View>
        <View style={styles.tabPill}>
          <PressScale onPress={() => setActiveTab('dashboard')} style={[styles.tabButton, activeTab === 'dashboard' && styles.tabButtonActive]}>
            <Text style={[styles.tabText, activeTab === 'dashboard' && styles.tabTextActive]}>DASHBOARD</Text>
          </PressScale>
          <PressScale onPress={() => setActiveTab('doddle')} style={[styles.tabButton, activeTab === 'doddle' && styles.tabButtonActive]}>
            <Text style={[styles.tabText, activeTab === 'doddle' && styles.tabTextActive]}>DODDLE</Text>
          </PressScale>
        </View>

        {activeTab === 'dashboard' ? (
          <View style={styles.carouselContainer}>
            <FlatList
              data={Array.from({ length: VIRTUAL_TOTAL_DAYS })}
              getItemLayout={(_, index) => ({ length: SCREEN_WIDTH, offset: SCREEN_WIDTH * index, index })}
              horizontal
              initialScrollIndex={INITIAL_CENTER_INDEX}
              keyExtractor={(_, index) => String(index)}
              maxToRenderPerBatch={2}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              pagingEnabled
              removeClippedSubviews={Platform.OS === 'android'}
              renderItem={renderDay}
              scrollEnabled={!isInputExpanded}
              showsHorizontalScrollIndicator={false}
              windowSize={3}
            />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.doddleContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {conversation.filter((message) => !message.content.startsWith('Feedback:')).length === 0 && (
              <Text style={styles.doddleEmpty}>Tell Doddle what is on your mind. It will turn your thoughts into a plan for review.</Text>
            )}
            {conversation.filter((message) => !message.content.startsWith('Feedback:')).map((message, index) => (
              <View key={`${message.role}-${index}`} style={[styles.chatBubble, message.role === 'user' ? styles.userBubble : styles.doddleBubble]}>
                <Text style={styles.chatLabel}>{message.role === 'user' ? 'YOU' : 'DODDLE'}</Text>
                <Text style={styles.chatText}>{message.content}</Text>
              </View>
            ))}
            {agentActivities.length > 0 && (
              <View style={styles.activityTrail}>
                <Text style={styles.activityHeading}>DODDLE IS WORKING</Text>
                {agentActivities.map((activity) => (
                  <View key={activity.id} style={styles.activityRow}>
                    <View style={[styles.activityIndicator, activity.status === 'running' && styles.activityIndicatorRunning, activity.status === 'completed' && styles.activityIndicatorCompleted, activity.status === 'failed' && styles.activityIndicatorFailed]} />
                    <Text style={styles.activityLabel}>{activity.label}</Text>
                    <Text style={styles.activityStatus}>{activity.status === 'running' ? 'Working' : activity.status === 'completed' ? 'Done' : 'Failed'}</Text>
                  </View>
                ))}
              </View>
            )}
            {proposals.length > 0 && (
              <View style={styles.proposalTrail}>
                <Text style={styles.activityHeading}>REVIEW DODDLE&apos;S PLAN</Text>
                {proposals.map((proposal) => (
                  <ProposalCard key={proposal.id} onApprove={() => void handleApproveProposal(proposal)} onChange={(changes) => handleProposalChange(proposal.id, changes)} onSkip={() => handleSkipProposal(proposal)} proposal={proposal} />
                ))}
              </View>
            )}
          </ScrollView>
        )}

        {(errorMessage || aiMessage) && (
          <Text style={[styles.feedbackText, errorMessage ? styles.errorText : styles.successText]}>
            {errorMessage ?? aiMessage}
          </Text>
        )}

        {activeTab === 'doddle' && <Animated.View
          style={[
            styles.inputTray,
            {
              alignSelf: isInputExpanded ? 'center' : 'flex-end',
              borderRadius: animatedRadius,
              marginRight: isInputExpanded ? 0 : 16,
              width: animatedWidth,
            },
          ]}
        >
          {isInputExpanded ? (
            <View style={styles.inputRow}>
              <TextInput
                ref={inputRef}
                editable={!isAiLoading}
                multiline
                onChangeText={setInputText}
                onSubmitEditing={() => void handleBrainDumpSubmit()}
                placeholder={isAiLoading ? 'Organizing your thought…' : 'Offload a thought…'}
                placeholderTextColor={COLORS.textMuted}
                returnKeyType="send"
                style={styles.textInput}
                value={inputText}
              />
              <PressScale
                accessibilityLabel="Process thought"
                disabled={!inputText.trim() || isAiLoading}
                onPress={() => void handleBrainDumpSubmit()}
                style={[styles.sendButton, (!inputText.trim() || isAiLoading) && styles.sendButtonDisabled]}
              >
                {isAiLoading ? (
                  <ActivityIndicator color={COLORS.textPrimary} size="small" />
                ) : (
                  <Text style={styles.sendButtonText}>↑</Text>
                )}
              </PressScale>
            </View>
          ) : (
            <PressScale accessibilityLabel="Add a thought" onPress={expandInput} style={styles.triggerButton}>
              <Text style={styles.triggerText}>OFFLOAD</Text>
            </PressScale>
          )}
        </Animated.View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  dismissOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 10 },
  mainLayout: { flex: 1, justifyContent: 'space-between' },
  topBar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 10 },
  greeting: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  settingsButton: { alignItems: 'center', height: 28, justifyContent: 'center', width: 28 },
  settingsButtonText: { color: COLORS.textSecondary, fontSize: 18 },
  tabPill: { alignSelf: 'center', backgroundColor: COLORS.pill, borderColor: COLORS.pillBorder, borderRadius: 999, borderWidth: 1, flexDirection: 'row', marginBottom: 4, marginTop: 10, padding: 3 },
  tabButton: { alignItems: 'center', borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8 },
  tabButtonActive: { backgroundColor: COLORS.accent },
  tabText: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  tabTextActive: { color: COLORS.textPrimary },
  carouselContainer: { flex: 1 },
  doddleContent: { padding: 16, paddingBottom: 100 },
  doddleEmpty: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 21, marginTop: 28, textAlign: 'center' },
  chatBubble: { borderRadius: 16, marginBottom: 10, padding: 14 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: COLORS.accent, maxWidth: '86%' },
  doddleBubble: { alignSelf: 'flex-start', backgroundColor: COLORS.card, borderColor: COLORS.cardBorder, borderWidth: 1, maxWidth: '90%' },
  chatLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 9, fontWeight: '900', letterSpacing: 0.8, marginBottom: 5 },
  chatText: { color: COLORS.textPrimary, fontSize: 14, lineHeight: 20 },
  cardWrapper: { width: SCREEN_WIDTH, flex: 1, paddingHorizontal: 16, paddingTop: 16 },
  dateHeading: {
    color: COLORS.textPrimary,
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  dayCard: {
    flex: 1,
    maxHeight: SCREEN_HEIGHT * 0.64,
    backgroundColor: COLORS.card,
    borderColor: COLORS.cardBorder,
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  statusLabel: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700', letterSpacing: 1.2 },
  countBadge: {
    backgroundColor: COLORS.pill,
    borderColor: COLORS.pillBorder,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  countText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '600' },
  progressSection: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  progressTrack: { backgroundColor: COLORS.bg, borderRadius: 999, flex: 1, height: 6, overflow: 'hidden' },
  progressFill: { backgroundColor: COLORS.accent, borderRadius: 999, height: '100%' },
  progressText: { color: COLORS.textMuted, fontSize: 10, fontWeight: '700', marginLeft: 9 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  todoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  todoContent: { flex: 1 },
  editTaskButton: { paddingLeft: 10, paddingVertical: 6 },
  editTaskText: { color: COLORS.textMuted, fontSize: 9, fontWeight: '900', letterSpacing: 0.5 },
  checkbox: {
    alignItems: 'center',
    backgroundColor: '#050505',
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 6,
    borderWidth: 1,
    height: 20,
    justifyContent: 'center',
    marginRight: 14,
    width: 20,
  },
  checkboxChecked: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  checkMark: { color: COLORS.textPrimary, fontSize: 12, fontWeight: '800', lineHeight: 14 },
  todoText: { color: '#E5E7EB', flex: 1, fontSize: 14, lineHeight: 20 },
  todoTextCompleted: { color: COLORS.textMuted, textDecorationLine: 'line-through' },
  taskTime: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  priorityGroup: { marginBottom: 10 },
  priorityGroupHeader: { alignItems: 'center', backgroundColor: COLORS.pill, borderRadius: 10, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 11, paddingVertical: 9 },
  priorityGroupLabel: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  priorityGroupCount: { color: COLORS.textMuted, fontSize: 11, fontWeight: '700' },
  priorityBadge: { borderRadius: 8, marginLeft: 8, paddingHorizontal: 7, paddingVertical: 3 },
  priorityBadgeHigh: { backgroundColor: '#5F2029' },
  priorityBadgeMedium: { backgroundColor: '#5A4720' },
  priorityBadgeLow: { backgroundColor: '#1F4B43' },
  priorityText: { color: COLORS.textPrimary, fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  emptyText: { color: COLORS.textSecondary, fontSize: 13, marginTop: 40, textAlign: 'center' },
  addTaskButton: { alignSelf: 'flex-end', marginTop: 12, paddingHorizontal: 12, paddingVertical: 10 },
  addTaskText: { color: COLORS.accent, fontSize: 11, fontWeight: '900', letterSpacing: 0.6 },
  activityTrail: {
    backgroundColor: COLORS.card,
    borderColor: COLORS.cardBorder,
    borderWidth: 1,
    borderRadius: 16,
    marginTop: 14,
    padding: 16,
  },
  proposalTrail: { marginTop: 14 },
  proposalCard: { backgroundColor: COLORS.card, borderColor: COLORS.cardBorder, borderRadius: 16, borderWidth: 1, marginBottom: 10, padding: 14 },
  proposalHeading: { color: COLORS.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1, marginBottom: 10 },
  proposalTaskLabel: { color: COLORS.textPrimary, fontSize: 14, fontWeight: '700', marginBottom: 10 },
  proposalInput: { backgroundColor: COLORS.bg, borderColor: COLORS.cardBorder, borderRadius: 9, borderWidth: 1, color: COLORS.textPrimary, fontSize: 13, marginBottom: 8, paddingHorizontal: 10, paddingVertical: 9 },
  proposalOption: { alignSelf: 'flex-start', backgroundColor: COLORS.pill, borderRadius: 8, marginBottom: 8, paddingHorizontal: 10, paddingVertical: 8 },
  proposalOptionText: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  deleteProposalText: { color: COLORS.danger, fontSize: 12, marginBottom: 10 },
  proposalActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  skipProposalButton: { alignItems: 'center', borderColor: COLORS.pillBorder, borderRadius: 9, borderWidth: 1, flex: 1, paddingVertical: 10 },
  skipProposalText: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  approveProposalButton: { alignItems: 'center', backgroundColor: COLORS.accent, borderRadius: 9, flex: 1, paddingVertical: 10 },
  approveProposalText: { color: COLORS.textPrimary, fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  activityHeading: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 1.2, marginBottom: 10 },
  activityRow: { alignItems: 'center', flexDirection: 'row', minHeight: 26 },
  activityIndicator: { borderRadius: 4, height: 8, marginRight: 9, width: 8 },
  activityIndicatorRunning: { backgroundColor: '#FCD34D' },
  activityIndicatorCompleted: { backgroundColor: COLORS.success },
  activityIndicatorFailed: { backgroundColor: COLORS.danger },
  activityLabel: { color: '#D1D5DB', flex: 1, fontSize: 12 },
  activityStatus: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '600' },
  feedbackText: { fontSize: 12, marginHorizontal: 20, marginTop: 8, textAlign: 'center' },
  errorText: { color: COLORS.danger },
  successText: { color: COLORS.success },
  inputTray: {
    backgroundColor: COLORS.accent,
    height: 52,
    justifyContent: 'center',
    marginBottom: 20,
    marginTop: 12,
    overflow: 'hidden',
    zIndex: 20,
  },
  triggerButton: { alignItems: 'center', height: '100%', justifyContent: 'center', width: '100%' },
  triggerText: { color: COLORS.textPrimary, fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  inputRow: { alignItems: 'center', flexDirection: 'row', paddingHorizontal: 12, width: '100%' },
  textInput: { color: COLORS.textPrimary, flex: 1, fontSize: 14, maxHeight: 40, paddingRight: 10, paddingVertical: 8 },
  sendButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 10,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  sendButtonDisabled: { backgroundColor: 'rgba(255,255,255,0.08)' },
  sendButtonText: { color: COLORS.textPrimary, fontSize: 18, fontWeight: '800', lineHeight: 20 },
  modalBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.7)', flex: 1, justifyContent: 'flex-end' },
  profileSheet: { backgroundColor: COLORS.card, borderColor: COLORS.cardBorder, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, maxHeight: '85%', padding: 24, width: '100%' },
  profileEyebrow: { color: COLORS.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginBottom: 10 },
  profileTitle: { color: COLORS.textPrimary, fontSize: 27, fontWeight: '900', letterSpacing: -0.5 },
  profileDescription: { color: COLORS.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 26, marginTop: 10 },
  fieldLabel: { color: COLORS.textSecondary, fontSize: 10, fontWeight: '800', letterSpacing: 1, marginBottom: 8, marginTop: 14 },
  profileInput: { backgroundColor: COLORS.bg, borderColor: COLORS.cardBorder, borderRadius: 12, borderWidth: 1, color: COLORS.textPrimary, fontSize: 14, paddingHorizontal: 14, paddingVertical: 14 },
  profilePrimaryButton: { alignItems: 'center', backgroundColor: COLORS.accent, borderRadius: 14, marginTop: 24, paddingVertical: 16 },
  profilePrimaryText: { color: COLORS.textPrimary, fontSize: 12, fontWeight: '900', letterSpacing: 0.5 },
  profileSecondaryButton: { alignItems: 'center', paddingVertical: 14 },
  profileSecondaryText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  reminderSection: { borderTopColor: COLORS.cardBorder, borderTopWidth: 1, marginTop: 10, paddingTop: 8 },
  timeControl: { flexDirection: 'row', gap: 8, justifyContent: 'space-between', marginTop: 8 },
  timeButton: { alignItems: 'center', backgroundColor: COLORS.pill, borderRadius: 9, flex: 1, paddingVertical: 10 },
  timeButtonText: { color: COLORS.textSecondary, fontSize: 9, fontWeight: '900' },
  reminderTime: { color: COLORS.textPrimary, fontSize: 14, fontWeight: '900', paddingHorizontal: 8, paddingTop: 9 },
});

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const REMINDER_ID_KEY = 'outdo.planning_reminder_id';
const REMINDER_TIME_KEY = 'outdo.planning_reminder_time';
const REMINDER_ENABLED_KEY = 'outdo.planning_reminder_enabled';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export type PlanningReminder = { enabled: boolean; time: string };

export async function getPlanningReminder(): Promise<PlanningReminder> {
  const [enabled, time] = await Promise.all([
    SecureStore.getItemAsync(REMINDER_ENABLED_KEY),
    SecureStore.getItemAsync(REMINDER_TIME_KEY),
  ]);
  return { enabled: enabled === 'true', time: time ?? '09:00' };
}

export async function savePlanningReminder(enabled: boolean, time: string, name: string): Promise<boolean> {
  const [hour, minute] = time.split(':').map(Number);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Invalid reminder time.');

  const previousId = await SecureStore.getItemAsync(REMINDER_ID_KEY);
  if (previousId) await Notifications.cancelScheduledNotificationAsync(previousId);

  if (!enabled) {
    await Promise.all([SecureStore.deleteItemAsync(REMINDER_ID_KEY), SecureStore.setItemAsync(REMINDER_ENABLED_KEY, 'false')]);
    return true;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('daily-planning', {
      name: 'Daily planning',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const permissions = await Notifications.getPermissionsAsync();
  const status = permissions.status === 'granted' ? permissions.status : (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return false;

  const identifier = await Notifications.scheduleNotificationAsync({
    content: { title: `Ready to plan, ${name}?`, body: 'Dump your thoughts and let Doddle organize the day.', sound: 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute, channelId: 'daily-planning' },
  });
  await Promise.all([
    SecureStore.setItemAsync(REMINDER_ID_KEY, identifier),
    SecureStore.setItemAsync(REMINDER_TIME_KEY, time),
    SecureStore.setItemAsync(REMINDER_ENABLED_KEY, 'true'),
  ]);
  return true;
}

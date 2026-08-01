import * as SecureStore from 'expo-secure-store';

const USER_NAME_KEY = 'outdo.user_name';
const OPENAI_API_KEY = 'outdo.openai_api_key';

export type UserProfile = {
  name: string | null;
  hasApiKey: boolean;
};

export async function getUserProfile(): Promise<UserProfile> {
  const [name, apiKey] = await Promise.all([
    SecureStore.getItemAsync(USER_NAME_KEY),
    SecureStore.getItemAsync(OPENAI_API_KEY),
  ]);

  return { name, hasApiKey: Boolean(apiKey) };
}

export async function saveUserName(name: string): Promise<void> {
  await SecureStore.setItemAsync(USER_NAME_KEY, name.trim());
}

export async function saveOpenAiApiKey(apiKey: string): Promise<void> {
  await SecureStore.setItemAsync(OPENAI_API_KEY, apiKey.trim());
}

export async function getOpenAiApiKey(): Promise<string | null> {
  return SecureStore.getItemAsync(OPENAI_API_KEY);
}

export async function deleteOpenAiApiKey(): Promise<void> {
  await SecureStore.deleteItemAsync(OPENAI_API_KEY);
}

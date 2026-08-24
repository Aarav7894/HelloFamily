import { useState } from "react";
import { Alert, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth-context";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import { deleteAccount } from "@/lib/family-api";

export default function SettingsScreen() {
  const { signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
  }

  function handleDeleteAccount() {
    Alert.alert(
      "Delete Account?",
      "This will permanently delete your account and all your data, including your check-in history and family connections. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setError(null);
            setDeletingAccount(true);
            try {
              await deleteAccount();
              await signOut().catch(() => {});
            } catch (err) {
              setError(
                getAuthErrorMessage(
                  err instanceof Error ? err : { message: String(err) },
                ),
              );
              setDeletingAccount(false);
            }
          },
        },
      ],
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 gap-6 px-6 pt-8">
        <Text variant="h1" className="text-left text-3xl">
          Settings
        </Text>
        <Button
          variant="outline"
          className="h-12"
          onPress={handleSignOut}
          disabled={signingOut || deletingAccount}
        >
          <Text>{signingOut ? "Logging Out..." : "Log Out"}</Text>
        </Button>
        <View className="gap-2">
          <Button
            variant="destructive"
            className="h-12"
            onPress={handleDeleteAccount}
            disabled={signingOut || deletingAccount}
          >
            <Text>
              {deletingAccount ? "Deleting Account..." : "Delete Account"}
            </Text>
          </Button>
          {error ? <Text className="text-destructive">{error}</Text> : null}
        </View>
      </View>
    </SafeAreaView>
  );
}

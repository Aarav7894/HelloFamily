import { Redirect, router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth-context";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import { supabase } from "@/lib/supabase";

const MIN_PASSWORD_LENGTH = 6;

export default function ResetPasswordScreen() {
  const { passwordRecovery, signOut } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!passwordRecovery) {
    return <Redirect href="/login" />;
  }

  async function handleSubmit() {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords don't match.");
      return;
    }

    setError(null);
    setSubmitting(true);

    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });

    if (updateError) {
      setSubmitting(false);
      setError(getAuthErrorMessage(updateError));
      return;
    }

    await signOut();
    router.replace("/login");
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 gap-6 px-6 pt-10">
        <View className="gap-1">
          <Text variant="h1" className="text-left text-3xl">
            Set a new password
          </Text>
          <Text variant="lead" className="text-left">
            Choose a new password for your account.
          </Text>
        </View>

        <View className="gap-4">
          <View className="gap-2">
            <Label nativeID="reset-password">New Password</Label>
            <Input
              aria-labelledby="reset-password"
              value={password}
              onChangeText={setPassword}
              placeholder="Create a password"
              secureTextEntry
              className="h-14 text-lg"
              editable={!submitting}
            />
          </View>
          <View className="gap-2">
            <Label nativeID="reset-confirm-password">Confirm Password</Label>
            <Input
              aria-labelledby="reset-confirm-password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Re-enter your password"
              secureTextEntry
              className="h-14 text-lg"
              editable={!submitting}
            />
          </View>
          {error ? <Text className="text-destructive">{error}</Text> : null}
        </View>

        <Button
          size="lg"
          className="h-14"
          onPress={handleSubmit}
          disabled={submitting}
        >
          <Text className="text-lg font-semibold">
            {submitting ? "Updating..." : "Update Password"}
          </Text>
        </Button>
      </View>
    </SafeAreaView>
  );
}

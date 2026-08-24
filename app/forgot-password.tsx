import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackButton } from "@/components/back-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import { supabase } from "@/lib/supabase";

// Loosened for pre-launch testing with placeholder addresses — tighten before shipping.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit() {
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }

    setError(null);
    setSubmitting(true);

    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email.trim(),
      { redirectTo: "hello-family://reset-password" },
    );

    setSubmitting(false);

    if (resetError) {
      setError(getAuthErrorMessage(resetError));
      return;
    }

    router.replace({
      pathname: "/forgot-password-sent",
      params: { email: email.trim() },
    });
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-row items-center px-2 pt-2">
        <BackButton />
      </View>
      <View className="flex-1 gap-6 px-6 pt-4">
        <View className="gap-1">
          <Text variant="h1" className="text-left text-3xl">
            Reset your password
          </Text>
          <Text variant="lead" className="text-left">
            Enter your email and we&apos;ll send you a link to reset your
            password.
          </Text>
        </View>

        <View className="gap-4">
          <View className="gap-2">
            <Label nativeID="forgot-email">Email</Label>
            <Input
              aria-labelledby="forgot-email"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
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
            {submitting ? "Sending Link..." : "Send Reset Link"}
          </Text>
        </Button>
      </View>
    </SafeAreaView>
  );
}

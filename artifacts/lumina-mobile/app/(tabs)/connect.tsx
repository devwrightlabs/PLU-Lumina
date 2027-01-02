import { Feather, Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback } from "react";
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLumina } from "@/context/LuminaContext";
import { useColors } from "@/hooks/useColors";

const FEATURES = [
  { icon: "shield-checkmark-outline" as const, label: "Zero-trust security" },
  { icon: "git-merge-outline" as const, label: "2-of-2 multi-sig" },
  { icon: "globe-outline" as const, label: "Omnichain bridge" },
  { icon: "flash-outline" as const, label: "Real-time tracking" },
] as const;

export default function ConnectScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { piSession, clearPiSession, setVaultId } = useLumina();

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const bottomPad = Platform.OS === "web" ? 34 : 0;

  const isConnected = piSession.status === "connected";

  const handleDisconnect = useCallback(() => {
    Alert.alert(
      "Disconnect Wallet",
      "Are you sure you want to disconnect your Pi Wallet?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: async () => {
            clearPiSession();
            setVaultId(null);
            await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          },
        },
      ],
    );
  }, [clearPiSession, setVaultId]);

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: colors.background }]}
      contentContainerStyle={[
        styles.content,
        { paddingTop: topPad + 16, paddingBottom: bottomPad + 100 },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
            PI NETWORK
          </Text>
          <Text style={[styles.pageTitle, { color: colors.gold }]}>Wallet</Text>
        </View>
        <View style={[styles.piIcon, { backgroundColor: colors.goldDim, borderColor: colors.border }]}>
          <Text style={[styles.piSymbol, { color: colors.gold }]}>π</Text>
        </View>
      </View>

      {isConnected ? (
        <View style={[styles.connectedCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.avatarCircle, { backgroundColor: colors.goldDim, borderColor: colors.gold }]}>
            <Text style={[styles.avatarText, { color: colors.gold }]}>
              {piSession.user?.username?.[0]?.toUpperCase() ?? "P"}
            </Text>
          </View>
          <Text style={[styles.connectedLabel, { color: colors.mutedForeground }]}>
            CONNECTED AS
          </Text>
          <Text style={[styles.username, { color: colors.gold }]}>
            {piSession.user?.username ?? "Pi User"}
          </Text>
          <Text style={[styles.uid, { color: colors.textDim }]}>
            UID: {piSession.user?.uid ?? "—"}
          </Text>

          <View style={styles.divider} />

          <View style={styles.sessionInfo}>
            <View style={[styles.sessionRow, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Ionicons name="key-outline" size={14} color={colors.mutedForeground} />
              <Text style={[styles.sessionLabel, { color: colors.mutedForeground }]}>JWT Token</Text>
              <View style={[styles.tokenDot, { backgroundColor: colors.success }]} />
              <Text style={[styles.sessionValue, { color: colors.success }]}>Active</Text>
            </View>
            <View style={[styles.sessionRow, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <MaterialCommunityIcons name="safe" size={14} color={colors.mutedForeground} />
              <Text style={[styles.sessionLabel, { color: colors.mutedForeground }]}>Custody</Text>
              <View style={[styles.tokenDot, { backgroundColor: colors.success }]} />
              <Text style={[styles.sessionValue, { color: colors.success }]}>None</Text>
            </View>
          </View>

          <Pressable
            onPress={handleDisconnect}
            style={({ pressed }) => [
              styles.disconnectBtn,
              { borderColor: colors.destructive, backgroundColor: pressed ? "rgba(248,113,113,0.10)" : "transparent" },
            ]}
          >
            <Feather name="log-out" size={14} color={colors.destructive} style={{ marginRight: 6 }} />
            <Text style={[styles.disconnectText, { color: colors.destructive }]}>Disconnect</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.gold }]}>CONNECT PI WALLET</Text>
            <Text style={[styles.cardDesc, { color: colors.mutedForeground }]} testID="pi-browser-sign-in-notice">
              Sign-in is only available in Pi Browser.
            </Text>
            <Pressable
              disabled
              accessibilityRole="button"
              accessibilityState={{ disabled: true }}
              style={[styles.connectBtn, { backgroundColor: colors.goldDim }]}
              testID="connect-btn"
            >
              <MaterialCommunityIcons
                name="wallet-plus-outline"
                size={16}
                color={colors.mutedForeground}
                style={{ marginRight: 8 }}
              />
              <Text style={[styles.connectBtnText, { color: colors.mutedForeground }]}>
                Connect Pi Wallet
              </Text>
            </Pressable>
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.gold }]}>VAULT FEATURES</Text>
            {FEATURES.map(({ icon, label }) => (
              <View key={label} style={styles.featureRow}>
                <View style={[styles.featureIcon, { backgroundColor: colors.goldDim }]}>
                  <Ionicons name={icon} size={16} color={colors.gold} />
                </View>
                <Text style={[styles.featureLabel, { color: colors.foreground }]}>{label}</Text>
              </View>
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 16 },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
  },
  sectionLabel: {
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 3,
    marginBottom: 2,
  },
  pageTitle: {
    fontSize: 28,
    fontFamily: "Inter_700Bold",
  },
  piIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  piSymbol: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
  },

  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 10,
    fontFamily: "Inter_700Bold",
    letterSpacing: 2.5,
    marginBottom: 8,
  },
  cardDesc: {
    fontSize: 13,
    fontFamily: "Inter_400Regular",
    lineHeight: 20,
    marginBottom: 16,
  },

  inputWrapper: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 48,
    marginBottom: 12,
  },
  inputPrefix: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    height: "100%",
  },

  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    fontFamily: "Inter_400Regular",
  },

  connectBtn: {
    borderRadius: 12,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  connectBtnText: {
    fontSize: 14,
    fontFamily: "Inter_700Bold",
    letterSpacing: 1,
  },

  connectedCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    marginBottom: 12,
    alignItems: "center",
  },
  avatarCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  avatarText: {
    fontSize: 26,
    fontFamily: "Inter_700Bold",
  },
  connectedLabel: {
    fontSize: 9,
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 2.5,
    marginBottom: 4,
  },
  username: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    marginBottom: 4,
  },
  uid: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    letterSpacing: 0.5,
    marginBottom: 16,
  },
  divider: {
    height: 1,
    width: "100%",
    backgroundColor: "rgba(240, 192, 64, 0.10)",
    marginBottom: 16,
  },
  sessionInfo: {
    width: "100%",
    gap: 8,
    marginBottom: 16,
  },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  sessionLabel: {
    flex: 1,
    fontSize: 12,
    fontFamily: "Inter_500Medium",
  },
  tokenDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sessionValue: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
  },

  disconnectBtn: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  disconnectText: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
  },

  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 0,
  },
  featureIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  featureLabel: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
  },
});

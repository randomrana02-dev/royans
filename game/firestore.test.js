const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_uid_123";
const BOB_UID = "bob_uid_456";
const ADMIN_UID = "admin_uid_999";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function pastDate(msOffset = 2000) {
  return new Date(Date.now() - msOffset);
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

function validUserPayload(uid, overrides = {}) {
  const ts = pastDate(5000);
  return {
    userId: uid,
    displayName: "Aarav Sharma",
    email: "aarav@example.com",
    authProvider: "google",
    preferredLanguage: "en",
    credits: 50,
    totalCreditsEarned: 50,
    totalQuestionsAsked: 0,
    adRewardsClaimedToday: 0,
    accountActive: true,
    createdAt: ts,
    updatedAt: ts,
    ...overrides,
  };
}

test("Unauthenticated users cannot read or write any collection", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).set(validUserPayload(ALICE_UID)));
  await assertFails(unauthDb.collection("credit_packages").get());
  await assertFails(unauthDb.collection("credit_transactions").where("userId", "==", ALICE_UID).get());
});

test("User profile create enforces 50 welcome credits and rejects tampering", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();

  // Valid create with 50 welcome credits
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).set(validUserPayload(ALICE_UID)));

  // Reject creating another user's profile
  await assertFails(aliceDb.collection("users").doc(BOB_UID).set(validUserPayload(BOB_UID)));

  // Reject tampering welcome credits to 5000
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID + "_2").set(validUserPayload(ALICE_UID + "_2", { credits: 5000 }))
  );

  // Reject ghost field
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID + "_3").set(validUserPayload(ALICE_UID + "_3", { isAdmin: true }))
  );
});

test("User profile update allows profile fields & exact -5 credit deduction, blocks credit inflation", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).set(validUserPayload(ALICE_UID)));

  // Allowed profile update
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      dateOfBirth: "1995-07-21",
      birthTime: "07:15 AM",
      birthPlace: "Varanasi, UP",
      preferredLanguage: "hi",
      updatedAt: pastDate(1000),
    })
  );

  // Allowed atomic -5 credit deduction
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      credits: 45,
      totalQuestionsAsked: 1,
      updatedAt: pastDate(500),
    })
  );

  // Reject client adding free credits
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      credits: 100,
      updatedAt: pastDate(200),
    })
  );

  // Reject cross-user read or update
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).update({ displayName: "Hacked", updatedAt: pastDate(100) }));
});

test("Conversations and messages enforce owner isolation and valid schema", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const ts = pastDate(3000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("conversations").doc("conv_1").set({
      userId: ALICE_UID,
      title: "Career Guidance 2027",
      topic: "career",
      language: "en",
      lastMessagePreview: "Namaste Rahu ji...",
      messageCount: 2,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("conversations").doc("conv_1")
      .collection("messages").doc("msg_1").set({
        userId: ALICE_UID,
        conversationId: "conv_1",
        sender: "user",
        text: "When will I get a job promotion?",
        creditsCharged: 0,
        createdAt: ts,
      })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("conversations").doc("conv_1")
      .collection("messages").doc("msg_2").set({
        userId: ALICE_UID,
        conversationId: "conv_1",
        sender: "rahu",
        text: "Namaste! According to Vedic wisdom...",
        creditsCharged: 5,
        modelUsed: "gemini-4-hydrogen",
        createdAt: pastDate(1000),
      })
  );

  // List own conversations
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).collection("conversations").get());

  // Bob cannot list or read Alice's conversations
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("conversations").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("conversations").doc("conv_1").get());
});

test("Credit transactions and purchases prevent forged client credits", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ts = pastDate(2000);

  // Welcome bonus & chat usage allowed
  await assertSucceeds(
    aliceDb.collection("credit_transactions").doc("tx_welcome").set({
      userId: ALICE_UID,
      type: "WELCOME_BONUS",
      amount: 50,
      balanceAfter: 50,
      description: "Welcome bonus credits",
      status: "COMPLETED",
      createdAt: ts,
    })
  );

  await assertSucceeds(
    aliceDb.collection("credit_transactions").doc("tx_chat").set({
      userId: ALICE_UID,
      type: "AI_CHAT_USAGE",
      amount: -5,
      balanceAfter: 45,
      description: "RAHU AI consultation",
      referenceId: "conv_1",
      status: "COMPLETED",
      createdAt: ts,
    })
  );

  // Forged AD_REWARD transaction from client must fail
  await assertFails(
    aliceDb.collection("credit_transactions").doc("tx_fake_ad").set({
      userId: ALICE_UID,
      type: "AD_REWARD",
      amount: 10,
      balanceAfter: 55,
      description: "Fake ad reward",
      status: "COMPLETED",
      createdAt: ts,
    })
  );

  // Pending purchase creation allowed; COMPLETED purchase from client must fail
  await assertSucceeds(
    aliceDb.collection("purchases").doc("ord_1").set({
      userId: ALICE_UID,
      packageId: "credits_50",
      packageTitle: "Starter Pack",
      creditsAmount: 50,
      amountInr: 49,
      paymentMethod: "GOOGLE_PLAY_BILLING",
      status: "PENDING",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  await assertFails(
    aliceDb.collection("purchases").doc("ord_fake").set({
      userId: ALICE_UID,
      packageId: "credits_1500",
      packageTitle: "Mega Pack",
      creditsAmount: 1500,
      amountInr: 999,
      paymentMethod: "UPI",
      status: "COMPLETED",
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Filtered query succeeds, unfiltered query fails for regular user
  await assertSucceeds(aliceDb.collection("credit_transactions").where("userId", "==", ALICE_UID).get());
  await assertFails(aliceDb.collection("credit_transactions").get());
  await assertSucceeds(aliceDb.collection("purchases").where("userId", "==", ALICE_UID).get());
  await assertFails(aliceDb.collection("purchases").get());
});

test("Admin access verifies admins collection & email_verified == true, rejects spoofed email", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection("admins").doc(ADMIN_UID).set({
      email: "owner@example.com",
      displayName: "Owner",
      createdAt: pastDate(10000),
    });
    await db.collection("users").doc(ALICE_UID).set(validUserPayload(ALICE_UID));
  });

  // Unverified spoofed admin email must fail
  const spoofedDb = testEnv.authenticatedContext("spoof_uid", {
    email: "randomrana02@gmail.com",
    email_verified: false,
  }).firestore();
  await assertFails(spoofedDb.collection("users").get());
  await assertFails(
    spoofedDb.collection("credit_packages").doc("credits_50").set({
      title: "Starter Pack",
      credits: 50,
      priceInr: 49,
      playProductId: "credits_50",
      packageActive: true,
      sortOrder: 1,
      createdAt: pastDate(1000),
      updatedAt: pastDate(1000),
    })
  );

  // Verified admin in /admins/{uid} succeeds
  const adminDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
  await assertSucceeds(adminDb.collection("users").get());
  await assertSucceeds(
    adminDb.collection("credit_packages").doc("credits_50").set({
      title: "Starter Pack",
      credits: 50,
      priceInr: 49,
      playProductId: "credits_50",
      badge: "STARTER",
      packageActive: true,
      sortOrder: 1,
      createdAt: pastDate(1000),
      updatedAt: pastDate(1000),
    })
  );

  // Regular user can read credit_packages, cannot modify them
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertSucceeds(aliceDb.collection("credit_packages").get());
  await assertFails(
    aliceDb.collection("credit_packages").doc("credits_50").update({
      priceInr: 1,
      updatedAt: pastDate(100),
    })
  );
});

test("Phone auth user profile without email works cleanly with rules", async () => {
  const phoneDb = testEnv.authenticatedContext("phone_user_2", {
    phone_number: "+919876543210",
  }).firestore();
  const payload = validUserPayload("phone_user_2", {
    authProvider: "phone",
    phoneNumber: "+919876543210",
  });
  delete payload.email;
  await assertSucceeds(phoneDb.collection("users").doc("phone_user_2").set(payload));
  await assertSucceeds(
    phoneDb.collection("users").doc("phone_user_2").update({
      credits: 45,
      totalQuestionsAsked: 1,
      updatedAt: pastDate(200),
    })
  );
});

test("Admin can configure valid AdMob Rewarded Ad Unit ID; non-admins and invalid App IDs (~) are rejected", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection("admins").doc(ADMIN_UID).set({
      email: "owner@example.com",
      displayName: "Owner",
      createdAt: pastDate(10000),
    });
  });

  const adminDb = testEnv.authenticatedContext(ADMIN_UID).firestore();
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const unauthDb = testEnv.unauthenticatedContext().firestore();

  // Reject App ID format (~) even from Admin
  await assertFails(
    adminDb.collection("app_config").doc("admob").set({
      rewardedAdUnitId: "ca-app-pub-3957937046414473~4002914366",
      updatedAt: pastDate(1000),
    })
  );

  // Reject non-admin writes
  await assertFails(
    aliceDb.collection("app_config").doc("admob").set({
      rewardedAdUnitId: "ca-app-pub-3940256099942544/5224354917",
      updatedAt: pastDate(1000),
    })
  );

  // Admin writes valid Rewarded Ad Unit ID (/)
  await assertSucceeds(
    adminDb.collection("app_config").doc("admob").set({
      rewardedAdUnitId: "ca-app-pub-3940256099942544/5224354917",
      updatedAt: pastDate(1000),
    })
  );

  // Signed-in user can read, unauthenticated cannot
  await assertSucceeds(aliceDb.collection("app_config").doc("admob").get());
  await assertFails(unauthDb.collection("app_config").doc("admob").get());
});

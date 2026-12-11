// Mela Scale for Unreal Engine 5. One subsystem per game instance; every function is callable from
// Blueprints (Get MelaScaleSubsystem) and from C++ (UMelaScaleSubsystem::Get(this)).
// Events are queued and posted in batches (every 5 s, or at 50 events) with the HTTP module.
// Each event has an event_id, so a batch resent after a network error is stored once.
#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "Containers/Ticker.h"
#include "Dom/JsonObject.h"
#include "MelaScaleSubsystem.generated.h"

UENUM(BlueprintType)
enum class EMelaProgressionStatus : uint8
{
	Start,
	Complete,
	Fail
};

UCLASS()
class MELASCALE_API UMelaScaleSubsystem : public UGameInstanceSubsystem
{
	GENERATED_BODY()

public:
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;

	/** The subsystem for this object's game instance, or null (e.g. no world). */
	static UMelaScaleSubsystem* Get(const UObject* WorldContextObject);

	/** Only needed if you don't use Project Settings → Plugins → Mela Scale. Empty platform = detect. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void Configure(const FString& InEndpoint, const FString& InApiKey, const FString& InPlatform, const FString& InRegion);

	/** Optional: the first event starts a session, and shutting down ends it. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void SessionStart();

	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void SessionEnd();

	/** A branded placement rendered on screen. Placement = the key from the game's Placements tab. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Placements")
	void Impression(const FString& Placement);

	/** At least half of it stayed on screen for a second (MelaPlacementComponent sends this for you). */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Placements")
	void Viewable(const FString& Placement, int32 DwellMs = 1000);

	/** The player touched, equipped, used or walked into it. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Placements")
	void Interaction(const FString& Placement);

	/** The player opened a brand link or offer. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Placements")
	void Click(const FString& Placement);

	/** An attributed purchase or sign-up. Placement and Currency may be empty. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Placements")
	void Conversion(float Value, const FString& Placement = TEXT(""), const FString& Currency = TEXT(""));

	/** Level started, completed or failed. Score < 0 = no score. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Progression")
	void Progression(EMelaProgressionStatus Status, const FString& Level, int32 Score = -1);

	/** Anything else. Name: 1-64 of a-z A-Z 0-9 _ . : - (e.g. item_crafted). */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale|Custom", meta = (AutoCreateRefTerm = "Props"))
	void TrackEvent(const FString& Name, const TMap<FString, FString>& Props);

	/** Your own anonymous player id (never an email or real name). */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void Identify(const FString& InPlayerId);

	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void SetRegion(const FString& InRegion);

	/** Send what's queued now. */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void Flush();

	/** Checks the key against the endpoint and writes the answer to the log (LogMelaScale). */
	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void VerifyKey();

	UFUNCTION(BlueprintPure, Category = "Mela Scale")
	bool IsConfigured() const { return !Endpoint.IsEmpty() && !ApiKey.IsEmpty(); }

	UFUNCTION(BlueprintPure, Category = "Mela Scale")
	bool HasSession() const { return !SessionId.IsEmpty(); }

	/** Goes up by one each time a session starts. */
	UFUNCTION(BlueprintPure, Category = "Mela Scale")
	int32 GetSessionNumber() const { return SessionNumber; }

	static FString DetectPlatform();

private:
	void Enqueue(const FString& Event, const FString& Placement, const FString& Name, const TSharedPtr<FJsonObject>& Props);
	void StartSession();
	bool Tick(float DeltaTime);
	void OnEnterBackground();
	static FString LoadOrCreatePlayerId();
	static FString PayloadFor(const TArray<TSharedPtr<FJsonObject>>& Batch);

	FString Endpoint;
	FString ApiKey;
	FString Platform = TEXT("pc");
	FString Region = TEXT("unknown");
	FString PlayerId;
	FString SessionId;
	double SessionStartedAt = 0.0;
	int32 SessionNumber = 0;
	TArray<TSharedPtr<FJsonObject>> Queue;
	bool bSending = false;
	double Backoff = 0.0;
	double NextFlushAt = 0.0;
	bool bDebug = false;
	FTSTicker::FDelegateHandle TickHandle;
	FDelegateHandle BackgroundHandle;
};

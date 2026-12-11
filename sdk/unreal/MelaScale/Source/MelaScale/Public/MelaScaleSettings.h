// Project Settings → Plugins → Mela Scale. Saved to Config/DefaultGame.ini.
#pragma once

#include "CoreMinimal.h"
#include "Engine/DeveloperSettings.h"
#include "MelaScaleSettings.generated.h"

UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Mela Scale"))
class MELASCALE_API UMelaScaleSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	UMelaScaleSettings() { CategoryName = TEXT("Plugins"); }

	/** https://<project>.supabase.co/functions/v1/ingest (Mela Scale → Settings → API keys) */
	UPROPERTY(Config, EditAnywhere, Category = "Connection")
	FString Endpoint;

	/** msk_… key for this game */
	UPROPERTY(Config, EditAnywhere, Category = "Connection")
	FString ApiKey;

	/** mobile, webgl, pc or console. Leave empty to detect it from the build platform. */
	UPROPERTY(Config, EditAnywhere, Category = "Connection")
	FString Platform;

	/** na, emea, apac or latam */
	UPROPERTY(Config, EditAnywhere, Category = "Connection")
	FString Region = TEXT("emea");

	/** Start a session as soon as the game instance starts. */
	UPROPERTY(Config, EditAnywhere, Category = "Behaviour")
	bool bAutoStartSession = true;

	/** Send events from Play In Editor too (handy while integrating; turn off once it works). */
	UPROPERTY(Config, EditAnywhere, Category = "Behaviour")
	bool bEnableInEditor = true;

	/** Log every batch and check the key on start. */
	UPROPERTY(Config, EditAnywhere, Category = "Behaviour")
	bool bDebugLog = false;
};

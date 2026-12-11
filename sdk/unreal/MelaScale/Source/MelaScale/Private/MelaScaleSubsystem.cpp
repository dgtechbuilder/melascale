#include "MelaScaleSubsystem.h"
#include "MelaScaleSettings.h"

#include "Engine/Engine.h"
#include "Engine/GameInstance.h"
#include "Engine/World.h"
#include "HAL/PlatformTime.h"
#include "HttpModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Dom/JsonValue.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/CoreDelegates.h"
#include "Misc/DateTime.h"
#include "Misc/Guid.h"
#include "Policies/CondensedJsonPrintPolicy.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

DEFINE_LOG_CATEGORY_STATIC(LogMelaScale, Log, All);

namespace MelaScaleConstants
{
	static constexpr int32 BatchSize = 50;
	static constexpr int32 MaxBatch = 500;
	static constexpr int32 MaxQueue = 2000;
	static constexpr double FlushSeconds = 5.0;
	static constexpr double MaxBackoff = 60.0;
}

void UMelaScaleSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	const UMelaScaleSettings* Settings = GetDefault<UMelaScaleSettings>();
	bDebug = Settings->bDebugLog;
	PlayerId = LoadOrCreatePlayerId();

	bool bAllowed = true;
#if WITH_EDITOR
	if (GIsEditor && !Settings->bEnableInEditor)
	{
		bAllowed = false;
	}
#endif
	if (bAllowed && !Settings->Endpoint.IsEmpty() && !Settings->ApiKey.IsEmpty())
	{
		Configure(Settings->Endpoint, Settings->ApiKey, Settings->Platform, Settings->Region);
		if (bDebug)
		{
			VerifyKey();
		}
		if (Settings->bAutoStartSession)
		{
			SessionStart();
		}
	}

	TickHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateUObject(this, &UMelaScaleSubsystem::Tick), 0.5f);
	BackgroundHandle = FCoreDelegates::ApplicationWillEnterBackgroundDelegate.AddUObject(this, &UMelaScaleSubsystem::OnEnterBackground);
}

void UMelaScaleSubsystem::Deinitialize()
{
	// Ends the session and sends what's queued. If the process exits at once the request may not finish;
	// the next launch can't resend it, which costs at most one session_end.
	SessionEnd();
	FTSTicker::GetCoreTicker().RemoveTicker(TickHandle);
	FCoreDelegates::ApplicationWillEnterBackgroundDelegate.Remove(BackgroundHandle);
	Super::Deinitialize();
}

UMelaScaleSubsystem* UMelaScaleSubsystem::Get(const UObject* WorldContextObject)
{
	const UWorld* World = GEngine ? GEngine->GetWorldFromContextObject(WorldContextObject, EGetWorldErrorMode::ReturnNull) : nullptr;
	const UGameInstance* GameInstance = World ? World->GetGameInstance() : nullptr;
	return GameInstance ? GameInstance->GetSubsystem<UMelaScaleSubsystem>() : nullptr;
}

void UMelaScaleSubsystem::Configure(const FString& InEndpoint, const FString& InApiKey, const FString& InPlatform, const FString& InRegion)
{
	Endpoint = InEndpoint.TrimStartAndEnd();
	ApiKey = InApiKey.TrimStartAndEnd();
	Platform = InPlatform.IsEmpty() ? DetectPlatform() : InPlatform;
	Region = InRegion.IsEmpty() ? FString(TEXT("unknown")) : InRegion;
	if (!IsConfigured())
	{
		UE_LOG(LogMelaScale, Warning, TEXT("Mela Scale needs the endpoint and API key (Project Settings > Plugins > Mela Scale)."));
	}
}

FString UMelaScaleSubsystem::DetectPlatform()
{
#if PLATFORM_ANDROID || PLATFORM_IOS
	return TEXT("mobile");
#elif defined(__EMSCRIPTEN__)
	return TEXT("webgl");
#elif PLATFORM_DESKTOP
	return TEXT("pc");
#else
	return TEXT("console");
#endif
}

FString UMelaScaleSubsystem::LoadOrCreatePlayerId()
{
	FString Id;
	if (GConfig && GConfig->GetString(TEXT("MelaScale"), TEXT("PlayerId"), Id, GGameUserSettingsIni) && !Id.IsEmpty())
	{
		return Id;
	}
	Id = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens).ToLower();
	if (GConfig)
	{
		GConfig->SetString(TEXT("MelaScale"), TEXT("PlayerId"), *Id, GGameUserSettingsIni);
		GConfig->Flush(false, GGameUserSettingsIni);
	}
	return Id;
}

void UMelaScaleSubsystem::Identify(const FString& InPlayerId)
{
	if (!InPlayerId.IsEmpty())
	{
		PlayerId = InPlayerId.Left(128);
	}
}

void UMelaScaleSubsystem::SetRegion(const FString& InRegion)
{
	Region = InRegion;
}

void UMelaScaleSubsystem::SessionStart()
{
	if (!SessionId.IsEmpty())
	{
		SessionEnd();
	}
	StartSession();
}

void UMelaScaleSubsystem::StartSession()
{
	if (!IsConfigured())
	{
		return;
	}
	SessionId = FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens).ToLower();
	SessionNumber++;
	SessionStartedAt = FPlatformTime::Seconds();
	Enqueue(TEXT("session_start"), FString(), FString(), nullptr);
}

void UMelaScaleSubsystem::SessionEnd()
{
	if (SessionId.IsEmpty())
	{
		return;
	}
	TSharedPtr<FJsonObject> Props = MakeShared<FJsonObject>();
	Props->SetNumberField(TEXT("duration_sec"), FMath::RoundToDouble(FPlatformTime::Seconds() - SessionStartedAt));
	Enqueue(TEXT("session_end"), FString(), FString(), Props);
	SessionId.Reset();
	Flush();
}

void UMelaScaleSubsystem::Impression(const FString& Placement)
{
	Enqueue(TEXT("impression"), Placement, FString(), nullptr);
}

void UMelaScaleSubsystem::Viewable(const FString& Placement, int32 DwellMs)
{
	TSharedPtr<FJsonObject> Props = MakeShared<FJsonObject>();
	Props->SetNumberField(TEXT("dwell_ms"), DwellMs);
	Enqueue(TEXT("viewable"), Placement, FString(), Props);
}

void UMelaScaleSubsystem::Interaction(const FString& Placement)
{
	Enqueue(TEXT("interaction"), Placement, FString(), nullptr);
}

void UMelaScaleSubsystem::Click(const FString& Placement)
{
	Enqueue(TEXT("click"), Placement, FString(), nullptr);
}

void UMelaScaleSubsystem::Conversion(float Value, const FString& Placement, const FString& Currency)
{
	TSharedPtr<FJsonObject> Props = MakeShared<FJsonObject>();
	Props->SetNumberField(TEXT("value"), Value);
	if (!Currency.IsEmpty())
	{
		Props->SetStringField(TEXT("currency"), Currency);
	}
	Enqueue(TEXT("conversion"), Placement, FString(), Props);
}

void UMelaScaleSubsystem::Progression(EMelaProgressionStatus Status, const FString& Level, int32 Score)
{
	TSharedPtr<FJsonObject> Props = MakeShared<FJsonObject>();
	const TCHAR* StatusText = Status == EMelaProgressionStatus::Start ? TEXT("start")
		: Status == EMelaProgressionStatus::Complete ? TEXT("complete") : TEXT("fail");
	Props->SetStringField(TEXT("status"), StatusText);
	Props->SetStringField(TEXT("level"), Level);
	if (Score >= 0)
	{
		Props->SetNumberField(TEXT("score"), Score);
	}
	Enqueue(TEXT("progression"), FString(), FString(), Props);
}

void UMelaScaleSubsystem::TrackEvent(const FString& Name, const TMap<FString, FString>& Props)
{
	TSharedPtr<FJsonObject> Json = MakeShared<FJsonObject>();
	for (const TPair<FString, FString>& Pair : Props)
	{
		Json->SetStringField(Pair.Key, Pair.Value);
	}
	Enqueue(TEXT("custom"), FString(), Name, Json);
}

void UMelaScaleSubsystem::Enqueue(const FString& Event, const FString& Placement, const FString& Name, const TSharedPtr<FJsonObject>& Props)
{
	if (!IsConfigured())
	{
		if (bDebug)
		{
			UE_LOG(LogMelaScale, Warning, TEXT("Not configured; %s dropped."), *Event);
		}
		return;
	}
	if (SessionId.IsEmpty() && Event != TEXT("session_start"))
	{
		StartSession();
	}

	TSharedPtr<FJsonObject> E = MakeShared<FJsonObject>();
	E->SetStringField(TEXT("event_id"), FGuid::NewGuid().ToString(EGuidFormats::Digits));
	E->SetStringField(TEXT("event"), Event);
	if (!Placement.IsEmpty())
	{
		E->SetStringField(TEXT("placement"), Placement);
	}
	if (!Name.IsEmpty())
	{
		E->SetStringField(TEXT("name"), Name);
	}
	E->SetStringField(TEXT("session_id"), SessionId);
	E->SetStringField(TEXT("player_id"), PlayerId);
	E->SetStringField(TEXT("platform"), Platform);
	E->SetStringField(TEXT("region"), Region);
	E->SetStringField(TEXT("ts"), FDateTime::UtcNow().ToIso8601());
	if (Props.IsValid())
	{
		E->SetObjectField(TEXT("props"), Props);
	}
	else
	{
		E->SetObjectField(TEXT("props"), MakeShared<FJsonObject>());
	}

	Queue.Add(E);
	if (Queue.Num() > MelaScaleConstants::MaxQueue)
	{
		Queue.RemoveAt(0, Queue.Num() - MelaScaleConstants::MaxQueue);
	}
	if (Queue.Num() >= MelaScaleConstants::BatchSize && Backoff <= 0.0)
	{
		Flush();
	}
}

FString UMelaScaleSubsystem::PayloadFor(const TArray<TSharedPtr<FJsonObject>>& Batch)
{
	TArray<TSharedPtr<FJsonValue>> Events;
	Events.Reserve(Batch.Num());
	for (const TSharedPtr<FJsonObject>& E : Batch)
	{
		Events.Add(MakeShared<FJsonValueObject>(E));
	}
	TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
	Root->SetArrayField(TEXT("events"), Events);
	FString Out;
	TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> Writer = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Out);
	FJsonSerializer::Serialize(Root, Writer);
	return Out;
}

void UMelaScaleSubsystem::Flush()
{
	if (bSending || Queue.Num() == 0 || !IsConfigured())
	{
		return;
	}
	const int32 Count = FMath::Min(Queue.Num(), MelaScaleConstants::MaxBatch);
	TArray<TSharedPtr<FJsonObject>> Batch(Queue.GetData(), Count);
	Queue.RemoveAt(0, Count);
	bSending = true;

	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
	Request->SetURL(Endpoint);
	Request->SetVerb(TEXT("POST"));
	Request->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
	Request->SetHeader(TEXT("x-api-key"), ApiKey);
	Request->SetContentAsString(PayloadFor(Batch));
	Request->OnProcessRequestComplete().BindWeakLambda(this, [this, Batch](FHttpRequestPtr Req, FHttpResponsePtr Response, bool bConnected)
	{
		bSending = false;
		const int32 Code = (bConnected && Response.IsValid()) ? Response->GetResponseCode() : 0;
		const FString Body = Response.IsValid() ? Response->GetContentAsString() : FString();
		if (Code == 0 || Code >= 500 || Code == 429)
		{
			// Network error or server busy: put the batch back and retry with backoff (5 s ... 60 s).
			// event_ids make the resend safe if the first attempt did arrive.
			Queue.Insert(Batch, 0);
			if (Queue.Num() > MelaScaleConstants::MaxQueue)
			{
				Queue.RemoveAt(MelaScaleConstants::MaxQueue, Queue.Num() - MelaScaleConstants::MaxQueue);
			}
			Backoff = FMath::Min(Backoff > 0.0 ? Backoff * 2.0 : MelaScaleConstants::FlushSeconds, MelaScaleConstants::MaxBackoff);
			NextFlushAt = FPlatformTime::Seconds() + Backoff;
			if (bDebug)
			{
				UE_LOG(LogMelaScale, Warning, TEXT("Send failed (%d), retrying in %.0f s"), Code, Backoff);
			}
			return;
		}
		Backoff = 0.0;
		if (Code == 401)
		{
			UE_LOG(LogMelaScale, Warning, TEXT("API key rejected: %s. Events dropped. Check the key in Mela Scale > Settings > API keys."), *Body);
		}
		else if (Code >= 400)
		{
			UE_LOG(LogMelaScale, Warning, TEXT("Batch refused (%d): %s. Events dropped."), Code, *Body);
		}
		else if (Body.Contains(TEXT("\"reason\"")))
		{
			UE_LOG(LogMelaScale, Warning, TEXT("Some events were rejected: %s"), *Body);
		}
		else if (bDebug)
		{
			UE_LOG(LogMelaScale, Log, TEXT("Sent %d events: %s"), Batch.Num(), *Body);
		}
	});
	Request->ProcessRequest();
}

void UMelaScaleSubsystem::VerifyKey()
{
	if (!IsConfigured())
	{
		UE_LOG(LogMelaScale, Warning, TEXT("Set the endpoint and API key first."));
		return;
	}
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
	Request->SetURL(Endpoint);
	Request->SetVerb(TEXT("GET"));
	Request->SetHeader(TEXT("x-api-key"), ApiKey);
	Request->OnProcessRequestComplete().BindLambda([](FHttpRequestPtr Req, FHttpResponsePtr Response, bool bConnected)
	{
		const int32 Code = (bConnected && Response.IsValid()) ? Response->GetResponseCode() : 0;
		const FString Body = Response.IsValid() ? Response->GetContentAsString() : FString(TEXT("no response"));
		if (Code == 200)
		{
			UE_LOG(LogMelaScale, Log, TEXT("Key OK: %s"), *Body);
		}
		else
		{
			UE_LOG(LogMelaScale, Warning, TEXT("Key check failed (%d): %s"), Code, *Body);
		}
	});
	Request->ProcessRequest();
}

bool UMelaScaleSubsystem::Tick(float DeltaTime)
{
	const double Now = FPlatformTime::Seconds();
	if (Now >= NextFlushAt)
	{
		NextFlushAt = Now + (Backoff > 0.0 ? Backoff : MelaScaleConstants::FlushSeconds);
		Flush();
	}
	return true;
}

void UMelaScaleSubsystem::OnEnterBackground()
{
	Flush();
}

#include "MelaPlacementComponent.h"
#include "MelaScaleSubsystem.h"

#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformTime.h"

UMelaPlacementComponent::UMelaPlacementComponent()
{
	PrimaryComponentTick.bCanEverTick = true;
	PrimaryComponentTick.TickInterval = 0.1f;
}

void UMelaPlacementComponent::Interact()
{
	if (UMelaScaleSubsystem* Mela = UMelaScaleSubsystem::Get(this))
	{
		Mela->Interaction(PlacementKey);
	}
}

void UMelaPlacementComponent::Click()
{
	if (UMelaScaleSubsystem* Mela = UMelaScaleSubsystem::Get(this))
	{
		Mela->Click(PlacementKey);
	}
}

float UMelaPlacementComponent::VisibleShare() const
{
	const AActor* Owner = GetOwner();
	if (!Owner || Owner->IsHidden() || !Owner->WasRecentlyRendered(0.2f))
	{
		return 0.f;
	}
	const UWorld* World = GetWorld();
	const APlayerController* PC = World ? World->GetFirstPlayerController() : nullptr;
	if (!PC)
	{
		return 0.f;
	}
	int32 Width = 0;
	int32 Height = 0;
	PC->GetViewportSize(Width, Height);
	if (Width <= 0 || Height <= 0)
	{
		return 0.f;
	}

	FVector Origin;
	FVector Extent;
	Owner->GetActorBounds(false, Origin, Extent);
	double X0 = TNumericLimits<double>::Max(), Y0 = TNumericLimits<double>::Max();
	double X1 = -TNumericLimits<double>::Max(), Y1 = -TNumericLimits<double>::Max();
	int32 Front = 0;
	for (int32 i = 0; i < 8; ++i)
	{
		const FVector Corner = Origin + FVector((i & 1) ? Extent.X : -Extent.X, (i & 2) ? Extent.Y : -Extent.Y, (i & 4) ? Extent.Z : -Extent.Z);
		FVector2D Screen;
		if (!PC->ProjectWorldLocationToScreen(Corner, Screen, false))
		{
			continue; // behind the camera
		}
		++Front;
		const double X = Screen.X / Width;
		const double Y = Screen.Y / Height;
		X0 = FMath::Min(X0, X); X1 = FMath::Max(X1, X);
		Y0 = FMath::Min(Y0, Y); Y1 = FMath::Max(Y1, Y);
	}
	if (Front == 0)
	{
		return 0.f;
	}
	const double Full = (X1 - X0) * (Y1 - Y0);
	if (!(Full > 0.0))
	{
		return 0.f;
	}
	const double W = FMath::Min(X1, 1.0) - FMath::Max(X0, 0.0);
	const double H = FMath::Min(Y1, 1.0) - FMath::Max(Y0, 0.0);
	if (W <= 0.0 || H <= 0.0)
	{
		return 0.f;
	}
	const double OnScreen = W * H;
	if (OnScreen < MinScreenShare)
	{
		return 0.f;
	}
	return static_cast<float>(FMath::Min(1.0, OnScreen / Full));
}

void UMelaPlacementComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)
{
	Super::TickComponent(DeltaTime, TickType, ThisTickFunction);
	UMelaScaleSubsystem* Mela = UMelaScaleSubsystem::Get(this);
	if (!Mela || !Mela->IsConfigured() || PlacementKey.IsEmpty())
	{
		return;
	}
	const float Share = VisibleShare();
	if (Session != Mela->GetSessionNumber() || (Share > 0.f && !Mela->HasSession()))
	{
		Session = Mela->GetSessionNumber();
		bImpressed = false;
		bViewed = false;
		InViewSince = -1.0;
	}
	if (Share > 0.f && !bImpressed)
	{
		bImpressed = true;
		Mela->Impression(PlacementKey);
		Session = Mela->GetSessionNumber();
	}
	const double Now = FPlatformTime::Seconds();
	if (Share >= ViewableShare)
	{
		if (InViewSince < 0.0)
		{
			InViewSince = Now;
		}
		const double Dwell = Now - InViewSince;
		if (!bViewed && Dwell >= ViewableSeconds)
		{
			bViewed = true;
			Mela->Viewable(PlacementKey, static_cast<int32>(Dwell * 1000.0 + 0.5));
		}
	}
	else
	{
		InViewSince = -1.0;
	}
}

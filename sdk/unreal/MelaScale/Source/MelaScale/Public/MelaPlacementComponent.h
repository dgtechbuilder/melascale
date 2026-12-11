// Add to a branded actor (billboard, vehicle wrap, shop sign) and set its placement key. Sends one
// impression when it first renders on screen and one viewable impression once at least half of it
// has stayed on screen for a second, each session. Call Interact / Click when the player uses it.
#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "MelaPlacementComponent.generated.h"

UCLASS(ClassGroup = (MelaScale), meta = (BlueprintSpawnableComponent, DisplayName = "Mela Placement"))
class MELASCALE_API UMelaPlacementComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UMelaPlacementComponent();

	/** The key from the game's Placements tab in Mela Scale. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Mela Scale")
	FString PlacementKey;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Mela Scale", meta = (ClampMin = "0.01", ClampMax = "1.0"))
	float ViewableShare = 0.5f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Mela Scale", meta = (ClampMin = "0.0"))
	float ViewableSeconds = 1.0f;

	/** Ignore it when it covers less than this share of the screen (too far away to read). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Mela Scale", meta = (ClampMin = "0.0", ClampMax = "0.05"))
	float MinScreenShare = 0.0025f;

	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void Interact();

	UFUNCTION(BlueprintCallable, Category = "Mela Scale")
	void Click();

	/** 0..1 share of the owning actor's bounds on screen for the first local player. */
	UFUNCTION(BlueprintPure, Category = "Mela Scale")
	float VisibleShare() const;

	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

private:
	int32 Session = -1;
	bool bImpressed = false;
	bool bViewed = false;
	double InViewSince = -1.0;
};

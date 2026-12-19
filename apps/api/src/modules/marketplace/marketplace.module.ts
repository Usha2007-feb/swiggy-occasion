import { Module } from '@nestjs/common';
import { OrganiserController, PublicEventsController, VendorController } from './marketplace.controller';
import { MarketplaceService } from './marketplace.service';

@Module({
  controllers: [OrganiserController, PublicEventsController, VendorController],
  providers: [MarketplaceService],
})
export class MarketplaceModule {}

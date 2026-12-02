import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { HealthController } from "./health.controller";
import { QueryController } from "./query.controller";
import { QueryService } from "./query.service";

@Module({
  controllers: [AuthController, HealthController, QueryController],
  providers: [QueryService],
})
export class AppModule {}

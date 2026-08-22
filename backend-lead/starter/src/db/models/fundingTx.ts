import { DataTypes, Model, Sequelize } from 'sequelize';

export type FundingTxType = 'deposit' | 'withdrawal';
export type FundingTxStatus = 'pending' | 'completed' | 'failed';

export class FundingTx extends Model {
  declare id: string;
  declare memberId: string;
  declare walletId: string;
  declare type: FundingTxType;
  declare status: FundingTxStatus;
  declare amount: string;
  declare pspRef: string | null;
  declare turnoverMultiplier: number | null;
}

export function initFundingTx(sequelize: Sequelize): void {
  FundingTx.init(
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      memberId: { type: DataTypes.UUID, allowNull: false },
      walletId: { type: DataTypes.UUID, allowNull: false },
      type: { type: DataTypes.STRING, allowNull: false },
      status: { type: DataTypes.STRING, allowNull: false },
      amount: { type: DataTypes.DECIMAL(36, 18), allowNull: false },
      pspRef: { type: DataTypes.STRING, allowNull: true, unique: true },
      turnoverMultiplier: { type: DataTypes.INTEGER, allowNull: true },
    },
    { sequelize, tableName: 'funding_txs', underscored: true },
  );
}
